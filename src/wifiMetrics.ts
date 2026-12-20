/**
 * Pure WiFi radio, signal, security, and display formatting helpers.
 *
 * Kept free of `gi://` imports so all functions are directly testable in Node.
 *
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright (C) Jalil Arfaoui <jalil@arfaoui.net>
 * Copyright (C) 2026 Bharat Dev Burman <bharat.singh7924@gmail.com>
 */

import {
    SIGNAL_THRESHOLDS,
    asChannelNumber,
    asSignalDbm,
    type ChannelNumber,
    type ChannelWidthMHz,
    type ConnectedInfo,
    type FrequencyBand,
    type FrequencyMHz,
    type ScannedNetwork,
    type SecurityProtocol,
    type SignalDbm,
    type SignalQuality,
} from './types.js';

const PLACEHOLDER = '--' as const;
const MIN_SIGNAL_DBM = -90;
const MAX_SIGNAL_DBM = -30;
// WiFi 7 theoretical max: 320 MHz, MCS 13 (4096-QAM 5/6), 4×4 MIMO, GI 0.8µs.
const MAX_SPEED_MBPS = 5760;
const MAX_CHANNEL_WIDTH_MHZ = 320;

const AP_FLAGS = {
    PRIVACY: 0x1,
} as const;

const AP_SECURITY = {
    NONE: 0x0,
    KEY_MGMT_PSK: 0x100,
    KEY_MGMT_802_1X: 0x200,
    KEY_MGMT_SAE: 0x400,
} as const;

export function estimateSignalDbm(strengthPercent: number): SignalDbm {
    return asSignalDbm(
        MIN_SIGNAL_DBM + (strengthPercent / 100) * (MAX_SIGNAL_DBM - MIN_SIGNAL_DBM)
    );
}

export function frequencyToChannel(frequency: FrequencyMHz): ChannelNumber {
    const freq = frequency as number;

    if (freq >= 2412 && freq <= 2484) {
        return asChannelNumber(freq === 2484 ? 14 : Math.round((freq - 2412) / 5) + 1);
    }
    if (freq >= 5170 && freq <= 5885) {
        return asChannelNumber(Math.round((freq - 5000) / 5));
    }
    if (freq === 5935) {
        return asChannelNumber(2);
    }
    if (freq >= 5955 && freq <= 7115) {
        return asChannelNumber(Math.round((freq - 5950) / 5));
    }

    return asChannelNumber(0);
}

export function frequencyToBand(frequency: FrequencyMHz): FrequencyBand {
    const freq = frequency as number;

    if (freq >= 2400 && freq < 2500) return '2.4 GHz';
    if (freq >= 5150 && freq < 5900) return '5 GHz';
    if (freq >= 5925 && freq <= 7125) return '6 GHz';
    return 'Unknown';
}

export function getSecurityProtocolFromFlags(
    apFlags: number,
    wpaFlags: number,
    rsnFlags: number
): SecurityProtocol {
    if (rsnFlags & AP_SECURITY.KEY_MGMT_SAE) return 'WPA3';
    if (rsnFlags & AP_SECURITY.KEY_MGMT_802_1X) return 'WPA2-Enterprise';
    if (rsnFlags & AP_SECURITY.KEY_MGMT_PSK) return 'WPA2';
    if (wpaFlags & AP_SECURITY.KEY_MGMT_802_1X) return 'WPA-Enterprise';
    if (wpaFlags & AP_SECURITY.KEY_MGMT_PSK) return 'WPA';
    if (wpaFlags === AP_SECURITY.NONE && rsnFlags === AP_SECURITY.NONE) {
        return apFlags & AP_FLAGS.PRIVACY ? 'WEP' : 'Open';
    }
    return 'Unknown';
}

export function getSignalQuality(signalStrength: SignalDbm | null): SignalQuality {
    if (signalStrength === null) return 'Unknown';

    const dbm = signalStrength as number;
    if (dbm >= SIGNAL_THRESHOLDS.Excellent) return 'Excellent';
    if (dbm >= SIGNAL_THRESHOLDS.Good) return 'Good';
    if (dbm >= SIGNAL_THRESHOLDS.Fair) return 'Fair';
    if (dbm >= SIGNAL_THRESHOLDS.Weak) return 'Weak';
    return 'Poor';
}

export function sortBySignalStrength(networks: ScannedNetwork[]): ScannedNetwork[] {
    return [...networks].sort((a, b) => (b.signalPercent as number) - (a.signalPercent as number));
}

export function groupBySSID(networks: ScannedNetwork[]): Map<string, ScannedNetwork[]> {
    const groups = new Map<string, ScannedNetwork[]>();

    for (const network of networks) {
        const existing = groups.get(network.ssid);
        if (existing) {
            existing.push(network);
        } else {
            groups.set(network.ssid, [network]);
        }
    }

    return groups;
}

export function getSpeedPercent(
    info: Pick<ConnectedInfo, 'txBitrate' | 'rxBitrate' | 'bitrate'>
): number {
    const speed = Math.max(info.txBitrate ?? 0, info.rxBitrate ?? 0, info.bitrate);
    if (speed <= 0) return 0;
    return Math.min(100, (Math.log(1 + speed) / Math.log(1 + MAX_SPEED_MBPS)) * 100);
}

export function getWidthPercent(width: ChannelWidthMHz | null): number {
    if (width === null) return 0;
    return Math.min(100, (width / MAX_CHANNEL_WIDTH_MHZ) * 100);
}

export function formatBitrate(
    info: Pick<ConnectedInfo, 'txBitrate' | 'rxBitrate' | 'bitrate'>
): string {
    const { txBitrate, rxBitrate, bitrate } = info;

    if (txBitrate !== null && rxBitrate !== null) {
        const tx = txBitrate as number;
        const rx = rxBitrate as number;
        return tx === rx ? `${tx} Mbit/s` : `↑${tx} ↓${rx} Mbit/s`;
    }
    if (txBitrate !== null) return `↑${txBitrate} Mbit/s`;
    if (rxBitrate !== null) return `↓${rxBitrate} Mbit/s`;
    return `${bitrate} Mbit/s`;
}

export function formatModulation(
    info: Pick<ConnectedInfo, 'mcs' | 'nss' | 'guardInterval'>
): string {
    const parts: string[] = [];

    if (info.mcs !== null) parts.push(`MCS ${info.mcs}`);
    if (info.nss !== null) parts.push(`${info.nss}×${info.nss} MIMO`);
    if (info.guardInterval !== null) parts.push(`GI ${info.guardInterval}µs`);

    return parts.length > 0 ? parts.join(' · ') : PLACEHOLDER;
}

export function formatApDetails(
    ap: Pick<ScannedNetwork, 'band' | 'channel' | 'bandwidth'>
): string {
    const parts = [ap.band, `Ch ${ap.channel}`];
    if ((ap.bandwidth as number) > 20) {
        parts.push(`${ap.bandwidth} MHz`);
    }
    return parts.join(' · ');
}

export function hexToRgb(hex: string): [number, number, number] {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
