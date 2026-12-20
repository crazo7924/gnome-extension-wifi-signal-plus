/**
 * WiFi Signal Plus - GNOME Shell Extension
 *
 * Displays WiFi generation (4/5/6/7) in the top bar with detailed info on hover.
 *
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright (C) Jalil Arfaoui <jalil@arfaoui.net>
 * Copyright (C) 2026 Bharat Dev Burman <bharat.singh7924@gmail.com>
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    WifiInfoService,
    isConnected,
    type WifiConnectionInfo,
    type ConnectedInfo,
    type ScannedNetwork,
} from './wifiInfo.js';
import {
    formatApDetails,
    formatBitrate,
    formatModulation,
    getSignalQuality,
    getSpeedPercent,
    getWidthPercent,
    hexToRgb,
} from './wifiMetrics.js';
import {
    GENERATION_CSS_CLASSES,
    getGenerationLabel,
    getGenerationDescription,
    getGenerationIconFilename,
} from './wifiGeneration.js';
import {
    getSignalQualityFromPercent,
    getSpeedQuality,
    type GenerationCssClass,
    type SignalDbm,
    type SpeedQuality,
    type WifiGeneration,
} from './types.js';

const REFRESH_INTERVAL_SECONDS = 5;
const BACKGROUND_SCAN_INTERVAL_SECONDS = 300;
const PLACEHOLDER = '--' as const;
const MIN_SIGNAL_DBM = -90;
const MAX_SIGNAL_DBM = -30;
const SIGNAL_HISTORY_MAX = 60;

const SIGNAL_QUALITY_BAR_COLORS: Readonly<Record<string, string>> = {
    Excellent: '#33d17a',
    Good: '#8ff0a4',
    Fair: '#f6d32d',
    Weak: '#ff7800',
    Poor: '#e01b24',
};

const SPEED_QUALITY_COLORS: Readonly<Record<SpeedQuality, string>> = {
    Excellent: '#c061cb',
    VeryGood: '#62a0ea',
    Good: '#33d17a',
    OK: '#f6d32d',
    Weak: '#ff7800',
    Poor: '#e01b24',
};

type MenuItemId = 'bitrate' | 'channelWidth' | 'mcs' | 'signal' | 'security' | 'bssid';

interface MenuSectionConfig {
    readonly title: string;
    readonly hasGraph?: boolean;
    readonly items: readonly {
        readonly id: MenuItemId;
        readonly label: string;
        readonly withBar?: boolean;
    }[];
}

const MENU_SECTIONS: readonly MenuSectionConfig[] = [
    {
        title: 'Performance',
        items: [
            { id: 'bitrate', label: 'Speed', withBar: true },
            { id: 'channelWidth', label: 'Width', withBar: true },
            { id: 'mcs', label: 'Modulation' },
        ],
    },
    {
        title: 'Signal',
        hasGraph: true,
        items: [
            { id: 'signal', label: 'Signal' },
            { id: 'security', label: 'Security' },
            { id: 'bssid', label: 'BSSID' },
        ],
    },
];

interface NearbyNetworkCard extends PopupMenu.PopupSubMenuMenuItem {
    _ssid: string;
}

export default class WifiSignalPlusExtension extends Extension {
    private indicator: PanelMenu.Button | null = null;
    private icon: St.Icon | null = null;
    private label: St.Label | null = null;
    private wifiService: WifiInfoService | null = null;
    private refreshTimeout: number | null = null;
    private backgroundScanTimeout: number | null = null;
    private signalGraph: St.DrawingArea | null = null;
    private readonly signalHistory: number[] = [];
    private readonly menuItems = new Map<
        MenuItemId,
        {
            value: St.Label;
            barFill?: St.Widget;
            barPercent?: number;
        }
    >();
    private headerSsidLabel: St.Label | null = null;
    private headerGenerationLabel: St.Label | null = null;
    private headerBandLabel: St.Label | null = null;
    private headerIcon: St.Icon | null = null;
    private accessPointsSeparator: PopupMenu.PopupSeparatorMenuItem | null = null;
    private accessPointsSection: PopupMenu.PopupMenuSection | null = null;
    private accessPointsItems: PopupMenu.PopupBaseMenuItem[] = [];
    private nearbySeparator: PopupMenu.PopupSeparatorMenuItem | null = null;
    private nearbySection: PopupMenu.PopupMenuSection | null = null;
    private nearbyItems: NearbyNetworkCard[] = [];
    private currentConnectedSsid: string | undefined;
    private currentConnectedBssid: string | undefined;
    private isMenuOpen = false;
    private enableEpoch = 0;

    enable(): void {
        const epoch = ++this.enableEpoch;
        this.wifiService = new WifiInfoService();
        this.wifiService
            .init()
            .then(() => {
                if (epoch !== this.enableEpoch) return;
                if (!this.wifiService) return;
                this.wifiService.requestScan();
                this.wifiService.watchDeviceSignals(() => {
                    this.wifiService?.requestScan();
                    this.scheduleRefresh();
                });
                this.createIndicator();
                this.scheduleRefresh();
                this.startRefreshTimer();
                this.startBackgroundScanTimer();
            })
            .catch(e => {
                console.error('[WiFi Signal Plus] Failed to initialize:', e);
            });
    }

    disable(): void {
        this.enableEpoch++;
        this.backgroundScanTimeout = this.stopTimer(this.backgroundScanTimeout);
        this.refreshTimeout = this.stopTimer(this.refreshTimeout);
        this.wifiService?.unwatchDeviceSignals();
        this.clearItems(this.accessPointsItems);
        this.clearItems(this.nearbyItems);
        this.indicator?.destroy();
        this.wifiService?.destroy();

        this.indicator = null;
        this.wifiService = null;
        this.icon = null;
        this.label = null;
        this.signalGraph = null;
        this.signalHistory.length = 0;
        this.menuItems.clear();
        this.headerSsidLabel = null;
        this.headerGenerationLabel = null;
        this.headerBandLabel = null;
        this.headerIcon = null;
        this.accessPointsSeparator = null;
        this.accessPointsSection = null;
        this.accessPointsItems = [];
        this.nearbySeparator = null;
        this.nearbySection = null;
        this.nearbyItems = [];
        this.refreshPending = false;
        this.refreshQueued = false;
        this.currentConnectedSsid = undefined;
        this.currentConnectedBssid = undefined;
        this.isMenuOpen = false;
    }

    private createIndicator(): void {
        this.indicator = new PanelMenu.Button(0.0, this.metadata.name, false);
        this.indicator.add_style_class_name('wifi-signal-plus-indicator');

        this.icon = new St.Icon({
            style_class: 'system-status-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.label = new St.Label({
            text: 'WiFi',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'wifi-signal-plus-label',
        });

        const box = new St.BoxLayout({ style_class: 'panel-status-menu-box' });
        box.add_child(this.icon);
        box.add_child(this.label);
        this.indicator.add_child(box);
        this.buildMenu();

        Main.panel.addToStatusArea(this.uuid, this.indicator);
    }

    private buildMenu(): void {
        if (!this.indicator) return;

        const menu = this.indicator.menu as PopupMenu.PopupMenu;
        menu.box.add_style_class_name('wifi-signal-plus-popup');
        menu.connect('open-state-changed', (_menu, isOpen: boolean) => {
            this.isMenuOpen = isOpen;
            if (isOpen) {
                this.backgroundScanTimeout = this.stopTimer(this.backgroundScanTimeout);
                this.scheduleRefresh();
            } else {
                this.startBackgroundScanTimer();
            }
            return undefined;
        });

        this.addConnectionHeader(menu);

        for (const section of MENU_SECTIONS) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(section.title));

            if (section.hasGraph) {
                this.addSignalGraph(menu);
            }

            for (const { id, label, withBar } of section.items) {
                this.addMenuItem(menu, id, label, Boolean(withBar));
            }
        }

        this.accessPointsSeparator = new PopupMenu.PopupSeparatorMenuItem('Access Points');
        this.accessPointsSeparator.visible = false;
        menu.addMenuItem(this.accessPointsSeparator);
        this.accessPointsSection = new PopupMenu.PopupMenuSection();
        this.accessPointsSection.actor.visible = false;
        menu.addMenuItem(this.accessPointsSection);

        this.nearbySeparator = new PopupMenu.PopupSeparatorMenuItem('Nearby Networks');
        menu.addMenuItem(this.nearbySeparator);

        this.nearbySection = new PopupMenu.PopupMenuSection();
        menu.addMenuItem(this.nearbySection);
    }

    private addConnectionHeader(menu: PopupMenu.PopupMenu): void {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_style_class_name('wifi-connection-header');

        const leftBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.headerSsidLabel = new St.Label({
            text: PLACEHOLDER,
            style_class: 'wifi-connection-header-ssid',
        });
        leftBox.add_child(this.headerSsidLabel);

        this.headerGenerationLabel = new St.Label({
            text: PLACEHOLDER,
            style_class: 'wifi-connection-header-generation',
        });
        leftBox.add_child(this.headerGenerationLabel);

        this.headerBandLabel = new St.Label({
            text: PLACEHOLDER,
            style_class: 'wifi-connection-header-band',
        });
        leftBox.add_child(this.headerBandLabel);

        item.add_child(leftBox);

        this.headerIcon = new St.Icon({
            icon_size: 48,
            style_class: 'wifi-connection-header-icon',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        item.add_child(this.headerIcon);

        menu.addMenuItem(item);
    }

    private addMenuItem(
        menu: PopupMenu.PopupMenu,
        id: MenuItemId,
        label: string,
        withBar = false
    ): void {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_style_class_name('wifi-popup-item');

        const labelWidget = new St.Label({
            text: label,
            style_class: 'wifi-popup-label',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const valueWidget = new St.Label({
            text: PLACEHOLDER,
            style_class: 'wifi-popup-value',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });

        let barFill: St.Widget | undefined;
        if (withBar) {
            const box = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
            });

            const row = new St.BoxLayout({ x_expand: true });
            row.add_child(labelWidget);
            row.add_child(valueWidget);
            box.add_child(row);

            const { barTrack, barFill: fill } = this.createBarGauge(
                null,
                () => this.menuItems.get(id)?.barPercent
            );
            barFill = fill;
            box.add_child(barTrack);

            item.add_child(box);
        } else {
            item.add_child(labelWidget);
            item.add_child(valueWidget);
        }

        menu.addMenuItem(item);
        this.menuItems.set(id, { value: valueWidget, barFill });
    }

    private addSignalGraph(menu: PopupMenu.PopupMenu): void {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_style_class_name('wifi-popup-item');

        this.signalGraph = new St.DrawingArea({
            style_class: 'wifi-signal-graph',
            x_expand: true,
        });
        this.signalGraph.connect('repaint', () => this.drawSignalGraph());

        item.add_child(this.signalGraph);
        menu.addMenuItem(item);
    }

    private drawSignalGraph(): void {
        if (!this.signalGraph) return;

        const cr = this.signalGraph.get_context();
        const [width, height] = this.signalGraph.get_surface_size();

        if (width === 0 || height === 0) {
            cr.$dispose();
            return;
        }

        // Background
        cr.setSourceRGBA(1, 1, 1, 0.05);
        cr.rectangle(0, 0, width, height);
        cr.fill();

        if (this.signalHistory.length < 2) {
            cr.$dispose();
            return;
        }

        const mapY = (dbm: number): number => {
            const normalized = Math.max(
                0,
                Math.min(1, (dbm - MIN_SIGNAL_DBM) / (MAX_SIGNAL_DBM - MIN_SIGNAL_DBM))
            );
            return height * (1 - normalized);
        };

        const stepX = width / (SIGNAL_HISTORY_MAX - 1);
        const startX = width - (this.signalHistory.length - 1) * stepX;

        const latest = this.signalHistory[this.signalHistory.length - 1];
        const quality = getSignalQuality(latest as SignalDbm);
        const [r, g, b] = hexToRgb(SIGNAL_QUALITY_BAR_COLORS[quality] ?? '#3584e4');

        // Filled area
        cr.moveTo(startX, height);
        for (let i = 0; i < this.signalHistory.length; i++) {
            cr.lineTo(startX + i * stepX, mapY(this.signalHistory[i]));
        }
        cr.lineTo(startX + (this.signalHistory.length - 1) * stepX, height);
        cr.closePath();
        cr.setSourceRGBA(r, g, b, 0.2);
        cr.fill();

        // Line on top
        cr.moveTo(startX, mapY(this.signalHistory[0]));
        for (let i = 1; i < this.signalHistory.length; i++) {
            cr.lineTo(startX + i * stepX, mapY(this.signalHistory[i]));
        }
        cr.setSourceRGBA(r, g, b, 0.8);
        cr.setLineWidth(1.5);
        cr.stroke();

        cr.$dispose();
    }

    private updateMenuItem(id: MenuItemId, value: string, barPercent?: number): void {
        const entry = this.menuItems.get(id);
        if (!entry) return;

        entry.value.set_text(value);

        if (entry.barFill !== undefined && barPercent !== undefined) {
            entry.barPercent = barPercent;
            const trackWidth = entry.barFill.get_parent()?.width ?? 0;
            if (trackWidth > 0) {
                entry.barFill.set_width(Math.round((barPercent / 100) * trackWidth));
            }
        }
    }

    private createGenerationGicon(generation: WifiGeneration): Gio.FileIcon | null {
        const iconFilename = getGenerationIconFilename(generation);
        if (!iconFilename) return null;

        const iconPath = GLib.build_filenamev([this.path, 'icons', iconFilename]);
        return new Gio.FileIcon({ file: Gio.File.new_for_path(iconPath) });
    }

    private createBarGauge(
        color: string | null,
        getPercent: () => number | undefined
    ): { barTrack: St.Widget; barFill: St.Widget } {
        const barTrack = new St.Widget({ style_class: 'wifi-bar-track', x_expand: true });
        const barFill = new St.Widget({ style_class: 'wifi-bar-fill' });
        if (color) {
            barFill.set_style(`background-color: ${color};`);
        }
        barTrack.add_child(barFill);
        barTrack.connect('notify::allocation', () => {
            const percent = getPercent();
            if (percent !== undefined && barTrack.width > 0) {
                barFill.set_width(Math.round((percent / 100) * barTrack.width));
            }
        });
        return { barTrack, barFill };
    }

    private updateHeaderIcon(generation: WifiGeneration): void {
        if (!this.headerIcon) return;

        const gicon = this.createGenerationGicon(generation);
        if (!gicon) {
            this.headerIcon.visible = false;
            return;
        }

        this.headerIcon.gicon = gicon;
        this.headerIcon.visible = true;
    }

    private refreshPending = false;
    private refreshQueued = false;

    private scheduleRefresh(): void {
        this.refresh().catch(e => {
            console.error('[WiFi Signal Plus] Refresh failed:', e);
        });
    }

    private async refresh(): Promise<void> {
        if (!this.wifiService || !this.label) return;
        if (this.refreshPending) {
            this.refreshQueued = true;
            return;
        }

        const epoch = this.enableEpoch;
        this.refreshPending = true;
        try {
            const info = await this.wifiService.getConnectionInfo();
            if (epoch !== this.enableEpoch || !this.wifiService) return;

            const nextBssid = isConnected(info) ? info.bssid : undefined;
            if (
                nextBssid &&
                this.currentConnectedBssid &&
                nextBssid !== this.currentConnectedBssid
            ) {
                this.signalHistory.length = 0;
            }

            this.currentConnectedSsid = isConnected(info) ? info.ssid : undefined;
            this.currentConnectedBssid = nextBssid;
            this.updateIndicatorLabel(info);
            this.updateMenuContent(info);

            if (this.isMenuOpen) {
                this.updateAccessPoints();
                this.updateNearbyNetworks();
            }
        } finally {
            if (epoch === this.enableEpoch) {
                this.refreshPending = false;
                if (this.refreshQueued) {
                    this.refreshQueued = false;
                    this.scheduleRefresh();
                }
            }
        }
    }

    private updateIndicatorLabel(info: WifiConnectionInfo): void {
        if (!this.indicator || !this.icon || !this.label) return;

        this.clearGenerationStyles();

        if (!isConnected(info)) {
            if (this.isMenuOpen) {
                this.indicator.menu.close(BoxPointer.PopupAnimation.NONE);
            }
            this.indicator.visible = false;
            return;
        }

        this.indicator.visible = true;

        const gicon = this.createGenerationGicon(info.generation);
        if (gicon) {
            this.icon.gicon = gicon;
            this.icon.visible = true;
            this.label.visible = false;
        } else {
            this.icon.visible = false;
            this.label.visible = true;
            this.label.set_text(getGenerationLabel(info.generation));
        }

        this.label.add_style_class_name(GENERATION_CSS_CLASSES[info.generation]);
    }

    private clearGenerationStyles(): void {
        if (!this.label) return;

        const cssClasses = Object.values(GENERATION_CSS_CLASSES) as GenerationCssClass[];
        for (const cssClass of cssClasses) {
            this.label.remove_style_class_name(cssClass);
        }
    }

    private updateMenuContent(info: WifiConnectionInfo): void {
        if (!isConnected(info)) {
            this.showDisconnectedState();
            return;
        }

        this.showConnectedState(info);
    }

    private showDisconnectedState(): void {
        this.headerSsidLabel?.set_text('Not connected');
        this.headerGenerationLabel?.set_text('');
        this.headerBandLabel?.set_text('');
        if (this.headerIcon) {
            this.headerIcon.visible = false;
        }

        for (const section of MENU_SECTIONS) {
            for (const { id } of section.items) {
                this.updateMenuItem(id, PLACEHOLDER, 0);
            }
        }

        this.clearItems(this.accessPointsItems);
        this.setAccessPointsVisible(false);

        this.signalHistory.length = 0;
        this.signalGraph?.queue_repaint();
    }

    private showConnectedState(info: ConnectedInfo): void {
        this.headerSsidLabel?.set_text(info.ssid);
        this.headerGenerationLabel?.set_text(getGenerationDescription(info.generation));
        this.headerBandLabel?.set_text(`${info.band} · Ch ${info.channel}`);
        this.updateHeaderIcon(info.generation);
        this.updateMenuItem('bitrate', formatBitrate(info), getSpeedPercent(info));
        this.updateMenuItem(
            'channelWidth',
            info.channelWidth !== null ? `${info.channelWidth} MHz` : PLACEHOLDER,
            getWidthPercent(info.channelWidth)
        );
        this.updateMenuItem('mcs', formatModulation(info));
        this.updateMenuItem(
            'signal',
            `${info.signalStrength} dBm (${getSignalQuality(info.signalStrength)})`
        );
        this.updateMenuItem('security', info.security);
        this.updateMenuItem('bssid', info.bssid);

        this.pushSignalHistory(info.signalStrength);
    }

    private pushSignalHistory(signalStrength: SignalDbm): void {
        this.signalHistory.push(signalStrength as number);
        if (this.signalHistory.length > SIGNAL_HISTORY_MAX) {
            this.signalHistory.shift();
        }
        this.signalGraph?.queue_repaint();
    }

    private updateAccessPoints(): void {
        if (!this.wifiService || !this.accessPointsSection) return;

        this.clearItems(this.accessPointsItems);

        if (!this.currentConnectedSsid) {
            this.setAccessPointsVisible(false);
            return;
        }

        const accessPoints = this.wifiService.getAccessPointsForSsid(this.currentConnectedSsid);

        if (accessPoints.length <= 1) {
            this.setAccessPointsVisible(false);
            return;
        }

        this.setAccessPointsVisible(true);

        for (const ap of accessPoints) {
            const isActive = ap.bssid === this.currentConnectedBssid?.toLowerCase();
            const row = this.createApRow(ap, isActive ? 'connected' : 'spacer');
            this.accessPointsSection.addMenuItem(row);
            this.accessPointsItems.push(row);
        }
    }

    private setAccessPointsVisible(visible: boolean): void {
        if (this.accessPointsSeparator) {
            this.accessPointsSeparator.visible = visible;
        }
        if (this.accessPointsSection) {
            this.accessPointsSection.actor.visible = visible;
        }
    }

    private clearItems(items: PopupMenu.PopupBaseMenuItem[]): void {
        for (const item of items) {
            item.destroy();
        }
        items.length = 0;
    }

    private updateNearbyNetworks(): void {
        if (!this.wifiService || !this.nearbySection) return;

        const grouped = this.wifiService.getAvailableNetworks(this.currentConnectedSsid);

        const expandedSsids = new Set(
            this.nearbyItems.filter(card => card.menu.isOpen).map(card => card._ssid)
        );

        this.clearItems(this.nearbyItems);

        for (const [ssid, networks] of grouped) {
            const card = this.createNetworkCard(ssid, networks[0], networks);
            this.nearbySection.addMenuItem(card);
            this.nearbyItems.push(card);

            if (expandedSsids.has(ssid)) {
                card.menu.open(BoxPointer.PopupAnimation.NONE);
            }
        }
    }

    private createNetworkCard(
        ssid: string,
        bestAp: ScannedNetwork,
        allAps: ScannedNetwork[]
    ): NearbyNetworkCard {
        const card = new PopupMenu.PopupSubMenuMenuItem(ssid) as NearbyNetworkCard;
        card._ssid = ssid;
        card.add_style_class_name('wifi-nearby-card');

        const barTrack = this.createCardHeader(card, ssid, bestAp, allAps.length);

        card.menu.connect(
            'open-state-changed',
            (_menu: PopupMenu.PopupSubMenu, isOpen: boolean): undefined => {
                barTrack.visible = !isOpen;
            }
        );

        for (const ap of allAps) {
            const row = this.createApRow(ap);
            card.menu.addMenuItem(row);
        }

        return card;
    }

    private createCardHeader(
        card: PopupMenu.PopupSubMenuMenuItem,
        ssid: string,
        bestAp: ScannedNetwork,
        apCount: number
    ): St.Widget {
        const headerBox = new St.BoxLayout({
            style_class: 'wifi-nearby-card-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const genIcon = this.createGenerationIcon(bestAp.generation, 'wifi-nearby-card-icon', 16);
        if (genIcon) {
            headerBox.add_child(genIcon);
        }

        const ssidLabel = new St.Label({
            text: ssid,
            style_class: 'wifi-nearby-card-ssid',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        headerBox.add_child(ssidLabel);

        const metricsBox = this.createCardMetrics(bestAp, apCount);
        headerBox.add_child(metricsBox);

        const outerBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        outerBox.add_child(headerBox);

        const quality = getSignalQualityFromPercent(bestAp.signalPercent);
        const signalColor = SIGNAL_QUALITY_BAR_COLORS[quality] ?? '#ffffff';

        const { barTrack } = this.createBarGauge(signalColor, () => bestAp.signalPercent as number);
        outerBox.add_child(barTrack);

        card.replace_child(card.label, outerBox);
        card.label.destroy();

        // Hide the expander (identified by .popup-menu-item-expander) instead of destroying it,
        // because PopupSubMenuMenuItem._setOpenState() animates _triangle on open/close.
        for (const child of card.get_children()) {
            const widget = child as St.Widget;
            if (widget.has_style_class_name?.('popup-menu-item-expander')) {
                widget.visible = false;
                break;
            }
        }

        return barTrack;
    }

    private createCardMetrics(ap: ScannedNetwork, apCount: number): St.BoxLayout {
        const box = new St.BoxLayout({
            style_class: 'wifi-nearby-card-header',
            y_align: Clutter.ActorAlign.CENTER,
        });

        // Security badge
        const secBadge = new St.Label({
            text: ap.security,
            style_class:
                ap.security === 'Open'
                    ? 'wifi-nearby-badge wifi-nearby-badge-open'
                    : 'wifi-nearby-badge',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(secBadge);

        // AP count
        if (apCount > 1) {
            const countLabel = new St.Label({
                text: `×${apCount}`,
                style_class: 'wifi-nearby-card-count',
                y_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(countLabel);
        }

        return box;
    }

    private createApRow(
        ap: ScannedNetwork,
        connectedIndicator: 'connected' | 'spacer' | 'none' = 'none'
    ): PopupMenu.PopupBaseMenuItem {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_style_class_name('wifi-nearby-ap');

        const indicator = this.createConnectedIndicator(connectedIndicator);
        if (indicator) {
            item.add_child(indicator);
        }

        const outerBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        const signalColor =
            SIGNAL_QUALITY_BAR_COLORS[getSignalQualityFromPercent(ap.signalPercent)] ?? '#ffffff';

        outerBox.add_child(this.createApInfoRow(ap, signalColor));
        outerBox.add_child(
            this.createBarGauge(signalColor, () => ap.signalPercent as number).barTrack
        );

        item.add_child(outerBox);
        return item;
    }

    private createConnectedIndicator(state: 'connected' | 'spacer' | 'none'): St.Widget | null {
        if (state === 'connected') {
            return new St.Icon({
                icon_name: 'emblem-ok-symbolic',
                icon_size: 12,
                style_class: 'wifi-ap-connected-icon',
                y_align: Clutter.ActorAlign.CENTER,
            });
        }
        return state === 'spacer' ? new St.Widget({ style_class: 'wifi-ap-icon-spacer' }) : null;
    }

    private createApInfoRow(ap: ScannedNetwork, signalColor: string): St.BoxLayout {
        const infoRow = new St.BoxLayout({ x_expand: true });

        const genIcon = this.createGenerationIcon(ap.generation, 'wifi-ap-gen-icon');
        if (genIcon) {
            infoRow.add_child(genIcon);
        }

        infoRow.add_child(
            new St.Label({
                text: ap.bssid.toUpperCase(),
                style_class: 'wifi-nearby-ap-bssid',
                y_align: Clutter.ActorAlign.CENTER,
            })
        );
        infoRow.add_child(
            new St.Label({
                text: formatApDetails(ap),
                style_class: 'wifi-nearby-ap-details',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            })
        );

        if ((ap.maxBitrate as number) > 0) {
            const speedLabel = new St.Label({
                text: `${ap.maxBitrate} Mbit/s`,
                style_class: 'wifi-nearby-ap-speed',
                y_align: Clutter.ActorAlign.CENTER,
            });
            speedLabel.set_style(`color: ${SPEED_QUALITY_COLORS[getSpeedQuality(ap.maxBitrate)]};`);
            infoRow.add_child(speedLabel);
        }

        const signalLabel = new St.Label({
            text: `${ap.signalPercent}%`,
            style_class: 'wifi-nearby-ap-signal',
            y_align: Clutter.ActorAlign.CENTER,
        });
        signalLabel.set_style(`color: ${signalColor};`);
        infoRow.add_child(signalLabel);

        return infoRow;
    }

    private createGenerationIcon(
        generation: WifiGeneration,
        styleClass: string,
        iconSize?: number
    ): St.Icon | null {
        const gicon = this.createGenerationGicon(generation);
        if (!gicon) return null;

        return new St.Icon({
            gicon,
            ...(iconSize !== undefined ? { icon_size: iconSize } : {}),
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    private startRefreshTimer(): void {
        this.refreshTimeout = this.stopTimer(this.refreshTimeout);
        this.refreshTimeout = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            REFRESH_INTERVAL_SECONDS,
            () => {
                this.scheduleRefresh();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    private startBackgroundScanTimer(): void {
        this.backgroundScanTimeout = this.stopTimer(this.backgroundScanTimeout);
        this.backgroundScanTimeout = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            BACKGROUND_SCAN_INTERVAL_SECONDS,
            () => {
                this.wifiService?.requestScan();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    private stopTimer(id: number | null): null {
        if (id !== null) {
            GLib.source_remove(id);
        }
        return null;
    }
}
