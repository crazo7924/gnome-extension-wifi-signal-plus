/**
 * WiFi Information Service
 *
 * Retrieves connection details from NetworkManager and `iw` command.
 *
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright (C) Jalil Arfaoui <jalil@arfaoui.net>
 * Copyright (C) 2026 Bharat Dev Burman <bharat.singh7924@gmail.com>
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import NM from 'gi://NM';

import {
    parseIwLinkOutput,
    parseIwScanDump,
    createEmptyIwLinkInfo,
    WIFI_GENERATIONS,
} from './wifiGeneration.js';
import {
    type WifiConnectionInfo,
    type ConnectedInfo,
    type DisconnectedInfo,
    type ScannedNetwork,
    type SignalQuality,
    type ChannelWidthMHz,
    type WifiGeneration,
    createDisconnectedInfo,
    isConnected,
    asFrequencyMHz,
    asSignalPercent,
    asBitrateMbps,
    asChannelWidthMHz,
} from './types.js';
import {
    estimateSignalDbm,
    frequencyToBand,
    frequencyToChannel,
    getSecurityProtocolFromFlags,
    getSignalQuality,
    groupBySSID,
    sortBySignalStrength,
} from './wifiMetrics.js';

export {
    type WifiConnectionInfo,
    type ConnectedInfo,
    type DisconnectedInfo,
    type ScannedNetwork,
    type SignalQuality,
    getSignalQuality,
    isConnected,
};

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(NM.DeviceWifi.prototype, 'request_scan_async', 'request_scan_finish');

export class WifiInfoService {
    private client: NM.Client | null = null;
    private initPromise: Promise<void> | null = null;
    private initCancellable: Gio.Cancellable | null = null;
    private watchedDevice: NM.DeviceWifi | null = null;
    private deviceSignalIds: number[] = [];
    private generationMap = new Map<string, WifiGeneration>();

    async init(): Promise<void> {
        if (this.client) return;
        if (this.initPromise) return this.initPromise;

        const cancellable = new Gio.Cancellable();
        this.initCancellable = cancellable;

        this.initPromise = new Promise((resolve, reject) => {
            NM.Client.new_async(cancellable, (_obj, result) => {
                try {
                    const client = NM.Client.new_finish(result);
                    if (cancellable.is_cancelled()) {
                        resolve();
                        return;
                    }
                    this.client = client;
                    resolve();
                } catch (e) {
                    if (cancellable.is_cancelled()) {
                        resolve();
                    } else {
                        reject(e);
                    }
                }
            });
        });

        return this.initPromise;
    }

    destroy(): void {
        this.initCancellable?.cancel();
        this.initCancellable = null;
        this.unwatchDeviceSignals();
        this.client = null;
        this.initPromise = null;
        this.generationMap.clear();
    }

    watchDeviceSignals(callback: () => void): void {
        this.unwatchDeviceSignals();

        const device = this.findWifiDevice();
        if (!device) return;

        this.watchedDevice = device;
        this.deviceSignalIds = [
            device.connect('state-changed', () => callback()),
            device.connect('notify::active-access-point', () => callback()),
            device.connect('notify::last-scan', () => this.refreshGenerationMap(device, callback)),
        ];

        this.refreshGenerationMap(device, callback);
    }

    unwatchDeviceSignals(): void {
        if (this.watchedDevice) {
            for (const id of this.deviceSignalIds) {
                GObject.signal_handler_disconnect(this.watchedDevice, id);
            }
        }
        this.watchedDevice = null;
        this.deviceSignalIds = [];
    }

    async getConnectionInfo(): Promise<WifiConnectionInfo> {
        if (!this.client) {
            return createDisconnectedInfo();
        }

        const wifiDevice = this.findWifiDevice();
        if (!wifiDevice) {
            return createDisconnectedInfo();
        }

        const interfaceName = wifiDevice.get_iface();

        if (wifiDevice.get_state() !== NM.DeviceState.ACTIVATED) {
            return createDisconnectedInfo(interfaceName);
        }

        const activeAp = wifiDevice.get_active_access_point();

        if (!activeAp) {
            return createDisconnectedInfo(interfaceName);
        }

        return this.buildConnectedInfo(wifiDevice, activeAp, interfaceName);
    }

    requestScan(): void {
        const device = this.findWifiDevice();
        if (!device) return;

        device.request_scan_async(null).catch(() => {
            // Rate-limited or permission denied - use cached results
        });
    }

    getAccessPointsForSsid(ssid: string): ScannedNetwork[] {
        if (!this.client) return [];

        const wifiDevice = this.findWifiDevice();
        if (!wifiDevice) return [];

        const lastScanSec = wifiDevice.get_last_scan() / 1000;
        const bestByBssid = new Map<string, ScannedNetwork>();

        for (const ap of wifiDevice.get_access_points()) {
            if (isStaleAccessPoint(ap, lastScanSec)) continue;

            const apSsid = this.decodeSsid(ap.get_ssid());
            if (apSsid !== ssid) continue;

            const bssid = (ap.get_bssid() ?? '').toLowerCase();
            if (!bssid) continue;

            const existing = bestByBssid.get(bssid);
            if (existing && (existing.signalPercent as number) >= ap.get_strength()) continue;

            bestByBssid.set(bssid, this.createScannedNetwork(ap, apSsid, bssid));
        }

        return sortBySignalStrength([...bestByBssid.values()]);
    }

    getAvailableNetworks(excludeSsid?: string): Map<string, ScannedNetwork[]> {
        if (!this.client) return new Map();

        const wifiDevice = this.findWifiDevice();
        if (!wifiDevice) return new Map();

        const lastScanSec = wifiDevice.get_last_scan() / 1000;
        const networks: ScannedNetwork[] = [];

        for (const ap of wifiDevice.get_access_points()) {
            if (isStaleAccessPoint(ap, lastScanSec)) continue;

            const ssid = this.decodeSsid(ap.get_ssid());
            if (!ssid || ssid === excludeSsid) continue;

            const bssid = (ap.get_bssid() ?? '').toLowerCase();
            if (!bssid) continue;

            networks.push(this.createScannedNetwork(ap, ssid, bssid));
        }

        return groupBySSID(sortBySignalStrength(networks));
    }

    private createScannedNetwork(ap: NM.AccessPoint, ssid: string, bssid: string): ScannedNetwork {
        const frequency = asFrequencyMHz(ap.get_frequency());
        return Object.freeze({
            ssid,
            bssid,
            frequency,
            channel: frequencyToChannel(frequency),
            band: frequencyToBand(frequency),
            bandwidth: getApBandwidth(ap),
            maxBitrate: asBitrateMbps(ap.get_max_bitrate() / 1000),
            signalPercent: asSignalPercent(ap.get_strength()),
            security: getSecurityProtocol(ap),
            generation: this.generationMap.get(bssid) ?? WIFI_GENERATIONS.UNKNOWN,
        });
    }

    private findWifiDevice(): NM.DeviceWifi | null {
        if (!this.client) return null;

        const devices = this.client.get_devices();

        for (const device of devices) {
            if (
                device instanceof NM.DeviceWifi &&
                device.get_state() === NM.DeviceState.ACTIVATED
            ) {
                return device;
            }
        }

        for (const device of devices) {
            if (device instanceof NM.DeviceWifi) {
                return device;
            }
        }

        return null;
    }

    private refreshGenerationMap(device: NM.DeviceWifi, callback: () => void): void {
        const interfaceName = device.get_iface();
        if (!interfaceName) return;

        this.runIw(['dev', interfaceName, 'scan', 'dump'])
            .then(stdout => {
                if (!stdout || this.watchedDevice !== device) return;
                const freshMap = parseIwScanDump(stdout);
                if (freshMap.size > 0) {
                    this.generationMap = freshMap;
                    callback();
                }
            })
            .catch(() => {
                // Graceful degradation
            });
    }

    private async runIw(args: string[]): Promise<string | null> {
        try {
            const proc = Gio.Subprocess.new(
                ['iw', ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            const [stdout] = await proc.communicate_utf8_async(null, null);
            return proc.get_successful() && stdout ? stdout : null;
        } catch {
            // iw not available or insufficient permissions - graceful degradation
            return null;
        }
    }

    private async buildConnectedInfo(
        device: NM.DeviceWifi,
        ap: NM.AccessPoint,
        interfaceName: string | null
    ): Promise<ConnectedInfo> {
        const iwInfo = await this.executeIwLink(interfaceName);
        const frequency = asFrequencyMHz(ap.get_frequency());
        const strengthPercent = ap.get_strength();

        return Object.freeze({
            connected: true as const,
            interfaceName,
            ssid: this.decodeSsid(ap.get_ssid()) ?? 'Unknown',
            bssid: ap.get_bssid() ?? 'Unknown',
            frequency,
            channel: frequencyToChannel(frequency),
            band: frequencyToBand(frequency),
            signalStrength: iwInfo.signal ?? estimateSignalDbm(strengthPercent),
            signalPercent: asSignalPercent(strengthPercent),
            bitrate: asBitrateMbps(device.get_bitrate() / 1000),
            security: getSecurityProtocol(ap),
            generation: iwInfo.generation,
            standard: iwInfo.standard,
            mcs: iwInfo.mcs,
            nss: iwInfo.nss,
            guardInterval: iwInfo.guardInterval,
            channelWidth: iwInfo.channelWidth,
            txBitrate: iwInfo.txBitrate,
            rxBitrate: iwInfo.rxBitrate,
        });
    }

    private async executeIwLink(interfaceName: string | null) {
        if (!interfaceName) return createEmptyIwLinkInfo();
        const stdout = await this.runIw(['dev', interfaceName, 'link']);
        return stdout ? parseIwLinkOutput(stdout) : createEmptyIwLinkInfo();
    }

    private decodeSsid(ssidBytes: GLib.Bytes | null): string | null {
        if (!ssidBytes) return null;
        const data = ssidBytes.get_data();
        return data ? new TextDecoder().decode(data) : null;
    }
}

function getSecurityProtocol(ap: NM.AccessPoint) {
    return getSecurityProtocolFromFlags(ap.get_flags(), ap.get_wpa_flags(), ap.get_rsn_flags());
}

const STALE_AP_TOLERANCE_SECONDS = 10;

function isStaleAccessPoint(ap: NM.AccessPoint, lastScanSec: number): boolean {
    if (lastScanSec <= 0) return false;

    const lastSeen = ap.get_last_seen();
    if (lastSeen === -1) return true;

    return lastSeen < lastScanSec - STALE_AP_TOLERANCE_SECONDS;
}

const DEFAULT_BANDWIDTH_MHZ = 20;

function getApBandwidth(ap: NM.AccessPoint): ChannelWidthMHz {
    const bandwidth = (ap as unknown as { get_bandwidth?: () => number }).get_bandwidth?.();
    return asChannelWidthMHz(bandwidth && bandwidth > 0 ? bandwidth : DEFAULT_BANDWIDTH_MHZ);
}
