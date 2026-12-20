import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    asBitrateMbps,
    asChannelNumber,
    asChannelWidthMHz,
    asFrequencyMHz,
    asMcsIndex,
    asSignalDbm,
    asSignalPercent,
    asSpatialStreams,
    GUARD_INTERVALS,
    WIFI_GENERATIONS,
    type ScannedNetwork,
} from './types.js';
import {
    estimateSignalDbm,
    formatApDetails,
    formatBitrate,
    formatModulation,
    frequencyToBand,
    frequencyToChannel,
    getSecurityProtocolFromFlags,
    getSignalQuality,
    getSpeedPercent,
    getWidthPercent,
    groupBySSID,
    hexToRgb,
    sortBySignalStrength,
} from './wifiMetrics.js';

function makeNetwork(overrides: Partial<ScannedNetwork> = {}): ScannedNetwork {
    return {
        ssid: 'TestNet',
        bssid: 'aa:bb:cc:dd:ee:ff',
        frequency: asFrequencyMHz(5180),
        channel: asChannelNumber(36),
        band: '5 GHz',
        bandwidth: asChannelWidthMHz(20),
        maxBitrate: asBitrateMbps(866),
        signalPercent: asSignalPercent(70),
        security: 'WPA2',
        generation: WIFI_GENERATIONS.WIFI_5,
        ...overrides,
    };
}

describe('estimateSignalDbm', () => {
    it('maps 0% to -90 dBm and 100% to -30 dBm', () => {
        assert.strictEqual(estimateSignalDbm(0), -90);
        assert.strictEqual(estimateSignalDbm(50), -60);
        assert.strictEqual(estimateSignalDbm(100), -30);
    });
});

describe('frequencyToChannel', () => {
    it('maps 2.4 GHz, 5 GHz (incl. U-NII-4), and 6 GHz (incl. ch 2)', () => {
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(2412)), 1);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(2484)), 14);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(5180)), 36);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(5885)), 177);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(5935)), 2);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(5955)), 1);
        assert.strictEqual(frequencyToChannel(asFrequencyMHz(0)), 0);
    });
});

describe('frequencyToBand', () => {
    it('classifies bands correctly', () => {
        assert.strictEqual(frequencyToBand(asFrequencyMHz(2437)), '2.4 GHz');
        assert.strictEqual(frequencyToBand(asFrequencyMHz(5220)), '5 GHz');
        assert.strictEqual(frequencyToBand(asFrequencyMHz(6115)), '6 GHz');
        assert.strictEqual(frequencyToBand(asFrequencyMHz(900)), 'Unknown');
    });
});

describe('getSecurityProtocolFromFlags', () => {
    it('prioritizes WPA3 > WPA2-Enterprise > WPA2 > WPA-Enterprise > WPA > WEP > Open', () => {
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0, 0x400), 'WPA3');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0x200, 0x200), 'WPA2-Enterprise');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0, 0x100), 'WPA2');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0x200, 0), 'WPA-Enterprise');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0x100, 0), 'WPA');
        assert.strictEqual(getSecurityProtocolFromFlags(0x1, 0, 0), 'WEP');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0, 0), 'Open');
        assert.strictEqual(getSecurityProtocolFromFlags(0, 0x1, 0), 'Unknown');
    });
});

describe('getSignalQuality', () => {
    it('returns expected quality tiers', () => {
        assert.strictEqual(getSignalQuality(null), 'Unknown');
        assert.strictEqual(getSignalQuality(asSignalDbm(-45)), 'Excellent');
        assert.strictEqual(getSignalQuality(asSignalDbm(-55)), 'Good');
        assert.strictEqual(getSignalQuality(asSignalDbm(-65)), 'Fair');
        assert.strictEqual(getSignalQuality(asSignalDbm(-75)), 'Weak');
        assert.strictEqual(getSignalQuality(asSignalDbm(-85)), 'Poor');
    });
});

describe('sortBySignalStrength and groupBySSID', () => {
    it('sorts descending without mutating input', () => {
        const a = makeNetwork({ ssid: 'Weak', signalPercent: asSignalPercent(30) });
        const b = makeNetwork({ ssid: 'Strong', signalPercent: asSignalPercent(90) });
        const sorted = sortBySignalStrength([a, b]);
        assert.strictEqual(sorted[0].ssid, 'Strong');
        assert.strictEqual(sorted[1].ssid, 'Weak');
        assert.strictEqual(a.ssid, 'Weak');
    });

    it('groups networks by SSID', () => {
        const grouped = groupBySSID([
            makeNetwork({ ssid: 'Home', bssid: '01' }),
            makeNetwork({ ssid: 'Guest', bssid: '02' }),
            makeNetwork({ ssid: 'Home', bssid: '03' }),
        ]);
        assert.strictEqual(grouped.get('Home')?.length, 2);
        assert.strictEqual(grouped.get('Guest')?.length, 1);
    });
});

describe('formatting and gauge helpers', () => {
    it('formats bitrate for symmetric, asymmetric, single-direction, and fallback', () => {
        assert.strictEqual(
            formatBitrate({
                txBitrate: asBitrateMbps(573),
                rxBitrate: asBitrateMbps(573),
                bitrate: asBitrateMbps(100),
            }),
            '573 Mbit/s'
        );
        assert.strictEqual(
            formatBitrate({
                txBitrate: asBitrateMbps(600),
                rxBitrate: asBitrateMbps(400),
                bitrate: asBitrateMbps(100),
            }),
            '↑600 ↓400 Mbit/s'
        );
        assert.strictEqual(
            formatBitrate({
                txBitrate: asBitrateMbps(600),
                rxBitrate: null,
                bitrate: asBitrateMbps(100),
            }),
            '↑600 Mbit/s'
        );
        assert.strictEqual(
            formatBitrate({
                txBitrate: null,
                rxBitrate: asBitrateMbps(400),
                bitrate: asBitrateMbps(100),
            }),
            '↓400 Mbit/s'
        );
        assert.strictEqual(
            formatBitrate({ txBitrate: null, rxBitrate: null, bitrate: asBitrateMbps(150) }),
            '150 Mbit/s'
        );
    });

    it('formats modulation and AP details', () => {
        assert.strictEqual(
            formatModulation({
                mcs: asMcsIndex(11),
                nss: asSpatialStreams(2),
                guardInterval: GUARD_INTERVALS.NORMAL,
            }),
            'MCS 11 · 2×2 MIMO · GI 0.8µs'
        );
        assert.strictEqual(formatModulation({ mcs: null, nss: null, guardInterval: null }), '--');
        assert.strictEqual(
            formatApDetails({
                band: '5 GHz',
                channel: asChannelNumber(36),
                bandwidth: asChannelWidthMHz(20),
            }),
            '5 GHz · Ch 36'
        );
        assert.strictEqual(
            formatApDetails({
                band: '5 GHz',
                channel: asChannelNumber(44),
                bandwidth: asChannelWidthMHz(80),
            }),
            '5 GHz · Ch 44 · 80 MHz'
        );
    });

    it('computes clamped gauge percentages and RGB tuples', () => {
        assert.strictEqual(
            getSpeedPercent({ txBitrate: null, rxBitrate: null, bitrate: asBitrateMbps(0) }),
            0
        );
        assert.strictEqual(
            getSpeedPercent({ txBitrate: null, rxBitrate: null, bitrate: asBitrateMbps(10000) }),
            100
        );
        assert.strictEqual(getWidthPercent(null), 0);
        assert.strictEqual(getWidthPercent(asChannelWidthMHz(160)), 50);
        assert.strictEqual(getWidthPercent(asChannelWidthMHz(640)), 100);
        assert.deepStrictEqual(hexToRgb('#ff0080'), [1, 0, 128 / 255]);
    });
});
