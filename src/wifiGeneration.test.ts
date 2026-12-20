import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseIwLinkOutput,
    parseIwScanDump,
    createEmptyIwLinkInfo,
    WIFI_GENERATIONS,
    IEEE_STANDARDS,
    GENERATION_CSS_CLASSES,
    getGenerationLabel,
    getGenerationDescription,
    getGenerationIconFilename,
    isKnownGeneration,
} from './wifiGeneration.js';
import {
    GUARD_INTERVALS,
    asBitrateMbps,
    asSignalPercent,
    getSignalQualityFromPercent,
    getSpeedQuality,
} from './types.js';

describe('createEmptyIwLinkInfo', () => {
    it('should create an object with all null values and UNKNOWN generation', () => {
        const info = createEmptyIwLinkInfo();

        assert.strictEqual(info.generation, WIFI_GENERATIONS.UNKNOWN);
        assert.strictEqual(info.standard, null);
        assert.strictEqual(info.mcs, null);
        assert.strictEqual(info.nss, null);
        assert.strictEqual(info.guardInterval, null);
        assert.strictEqual(info.channelWidth, null);
        assert.strictEqual(info.txBitrate, null);
        assert.strictEqual(info.rxBitrate, null);
        assert.strictEqual(info.signal, null);
        assert.strictEqual(info.frequency, null);
        assert.strictEqual(info.ssid, null);
        assert.strictEqual(info.bssid, null);
    });

    it('should return a frozen object', () => {
        const info = createEmptyIwLinkInfo();
        assert.strictEqual(Object.isFrozen(info), true);
    });
});

describe('isKnownGeneration', () => {
    it('should return true for known generations', () => {
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_1), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_2), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_3), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_4), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_5), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_6), true);
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.WIFI_7), true);
    });

    it('should return false for UNKNOWN', () => {
        assert.strictEqual(isKnownGeneration(WIFI_GENERATIONS.UNKNOWN), false);
    });
});

describe('parseIwLinkOutput', () => {
    it('should return empty info for empty input', () => {
        const result = parseIwLinkOutput('');

        assert.strictEqual(result.generation, WIFI_GENERATIONS.UNKNOWN);
        assert.strictEqual(result.ssid, null);
    });

    it('should return empty info for "Not connected"', () => {
        const result = parseIwLinkOutput('Not connected.');

        assert.strictEqual(result.generation, WIFI_GENERATIONS.UNKNOWN);
    });

    it('should not misparse an SSID containing "Not connected"', () => {
        const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	SSID: Router Not connected
	freq: 5180
	signal: -50 dBm
	tx bitrate: 866.7 MBit/s VHT-MCS 9 80MHz VHT-NSS 2`;

        const result = parseIwLinkOutput(iwOutput);

        assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_5);
        assert.strictEqual(result.ssid, 'Router Not connected');
    });

    it('should return a frozen result', () => {
        const result = parseIwLinkOutput('Connected to 00:00:00:00:00:00 (on wlan0)');
        assert.strictEqual(Object.isFrozen(result), true);
    });

    describe('WiFi 6 (HE) detection', () => {
        it('should detect WiFi 6 from real iw output', () => {
            const iwOutput = `Connected to ae:8b:a9:51:30:23 (on wlp192s0)
	SSID: LaccordeonCoworking
	freq: 5220.0
	RX: 1533905496 bytes (1321800 packets)
	TX: 220138288 bytes (525917 packets)
	signal: -39 dBm
	rx bitrate: 573.5 MBit/s 40MHz HE-MCS 11 HE-NSS 2 HE-GI 0 HE-DCM 0
	tx bitrate: 573.5 MBit/s 40MHz HE-MCS 11 HE-NSS 2 HE-GI 0 HE-DCM 0
	bss flags: short-slot-time
	dtim period: 3
	beacon int: 100`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_6);
            assert.strictEqual(result.standard, '802.11ax');
            assert.strictEqual(result.ssid, 'LaccordeonCoworking');
            assert.strictEqual(result.bssid, 'ae:8b:a9:51:30:23');
            assert.strictEqual(result.frequency, 5220.0);
            assert.strictEqual(result.signal, -39);
            assert.strictEqual(result.mcs, 11);
            assert.strictEqual(result.nss, 2);
            assert.strictEqual(result.guardInterval, GUARD_INTERVALS.NORMAL);
            assert.strictEqual(result.channelWidth, 40);
            assert.strictEqual(result.txBitrate, 573.5);
            assert.strictEqual(result.rxBitrate, 573.5);
        });

        it('should parse all HE guard interval values correctly', () => {
            const testCases = [
                { gi: '0', expected: GUARD_INTERVALS.NORMAL },
                { gi: '1', expected: GUARD_INTERVALS.LONG_1 },
                { gi: '2', expected: GUARD_INTERVALS.LONG_2 },
            ] as const;

            for (const { gi, expected } of testCases) {
                const iwOutput = `Connected to 00:00:00:00:00:00 (on wlan0)
	tx bitrate: 100 MBit/s HE-MCS 5 HE-NSS 1 HE-GI ${gi}`;

                const result = parseIwLinkOutput(iwOutput);

                assert.strictEqual(result.guardInterval, expected);
            }
        });
    });

    describe('WiFi 5 (VHT) detection', () => {
        it('should detect WiFi 5 connection', () => {
            const iwOutput = `Connected to 00:11:22:33:44:55 (on wlan0)
	SSID: MyNetwork
	freq: 5180
	signal: -55 dBm
	tx bitrate: 866.7 MBit/s VHT-MCS 9 80MHz VHT-NSS 2
	rx bitrate: 650.0 MBit/s VHT-MCS 7 80MHz short GI VHT-NSS 2`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_5);
            assert.strictEqual(result.standard, '802.11ac');
            assert.strictEqual(result.mcs, 9);
            assert.strictEqual(result.nss, 2);
            assert.strictEqual(result.channelWidth, 80);
        });

        it('should detect short GI for VHT', () => {
            const iwOutput = `Connected to 00:00:00:00:00:00 (on wlan0)
	tx bitrate: 100 MBit/s VHT-MCS 5 20MHz short GI VHT-NSS 1`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.guardInterval, GUARD_INTERVALS.SHORT);
        });

        it('should use normal GI when short GI not present', () => {
            const iwOutput = `Connected to 00:00:00:00:00:00 (on wlan0)
	tx bitrate: 100 MBit/s VHT-MCS 5 20MHz VHT-NSS 1`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.guardInterval, GUARD_INTERVALS.NORMAL);
        });
    });

    describe('WiFi 4 (HT) detection', () => {
        it('should detect WiFi 4 connection', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	SSID: OldRouter
	freq: 2437
	signal: -65 dBm
	tx bitrate: 72.2 MBit/s MCS 7 20MHz short GI
	rx bitrate: 65.0 MBit/s MCS 6 20MHz`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_4);
            assert.strictEqual(result.standard, '802.11n');
            assert.strictEqual(result.mcs, 7);
            assert.strictEqual(result.nss, 1);
            assert.strictEqual(result.channelWidth, 20);
            assert.strictEqual(result.guardInterval, GUARD_INTERVALS.SHORT);
        });

        it('should derive NSS from MCS index', () => {
            const testCases = [
                { mcs: 0, expectedNss: 1 },
                { mcs: 7, expectedNss: 1 },
                { mcs: 8, expectedNss: 2 },
                { mcs: 15, expectedNss: 2 },
                { mcs: 16, expectedNss: 3 },
                { mcs: 23, expectedNss: 3 },
            ];

            for (const { mcs, expectedNss } of testCases) {
                const iwOutput = `Connected to 00:00:00:00:00:00 (on wlan0)
	tx bitrate: 100 MBit/s MCS ${mcs} 20MHz`;

                const result = parseIwLinkOutput(iwOutput);

                assert.strictEqual(result.nss, expectedNss);
            }
        });
    });

    describe('WiFi 7 (EHT) detection', () => {
        it('should detect WiFi 7 connection', () => {
            const iwOutput = `Connected to 11:22:33:44:55:66 (on wlan0)
	SSID: WiFi7Network
	freq: 6115
	signal: -45 dBm
	tx bitrate: 2882.4 MBit/s 160MHz EHT-MCS 13 EHT-NSS 2 EHT-GI 0
	rx bitrate: 2882.4 MBit/s 160MHz EHT-MCS 13 EHT-NSS 2 EHT-GI 0`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_7);
            assert.strictEqual(result.standard, '802.11be');
            assert.strictEqual(result.mcs, 13);
            assert.strictEqual(result.nss, 2);
            assert.strictEqual(result.channelWidth, 160);
        });
    });

    describe('fallback to RX bitrate', () => {
        it('should use RX bitrate when TX has no generation info', () => {
            const iwOutput = `Connected to 00:00:00:00:00:00 (on wlan0)
	tx bitrate: 100 MBit/s
	rx bitrate: 200 MBit/s HE-MCS 9 HE-NSS 2 HE-GI 1 40MHz`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_6);
            assert.strictEqual(result.txBitrate, 100);
            assert.strictEqual(result.rxBitrate, 200);
        });
    });
});

describe('legacy WiFi detection', () => {
    describe('WiFi 2 (802.11a) - 5 GHz legacy', () => {
        it('should detect WiFi 2 for 5 GHz without generation markers', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	SSID: LegacyNetwork
	freq: 5180
	signal: -60 dBm
	tx bitrate: 54.0 MBit/s
	rx bitrate: 48.0 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_2);
            assert.strictEqual(result.standard, '802.11a');
        });
    });

    describe('WiFi 1 (802.11b) - 2.4 GHz low bitrate', () => {
        it('should detect WiFi 1 for 2.4 GHz with bitrate <= 11 Mbps', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	SSID: VeryOldNetwork
	freq: 2437
	signal: -70 dBm
	tx bitrate: 11.0 MBit/s
	rx bitrate: 5.5 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_1);
            assert.strictEqual(result.standard, '802.11b');
        });

        it('should detect WiFi 1 for 2.4 GHz with 1 Mbps bitrate', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	freq: 2412
	signal: -80 dBm
	tx bitrate: 1.0 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_1);
        });
    });

    describe('WiFi 3 (802.11g) - 2.4 GHz high bitrate', () => {
        it('should detect WiFi 3 for 2.4 GHz with bitrate > 11 Mbps', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	SSID: OlderNetwork
	freq: 2437
	signal: -55 dBm
	tx bitrate: 54.0 MBit/s
	rx bitrate: 36.0 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_3);
            assert.strictEqual(result.standard, '802.11g');
        });

        it('should detect WiFi 3 for 2.4 GHz with 12 Mbps bitrate', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	freq: 2462
	signal: -65 dBm
	tx bitrate: 12.0 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_3);
        });
    });

    describe('no legacy detection when generation already known', () => {
        it('should not override WiFi 4 detection with legacy', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	freq: 2437
	signal: -65 dBm
	tx bitrate: 72.2 MBit/s MCS 7 20MHz short GI`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.WIFI_4);
        });
    });

    describe('no legacy detection without enough info', () => {
        it('should remain UNKNOWN without frequency', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	signal: -65 dBm
	tx bitrate: 54.0 MBit/s`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.UNKNOWN);
        });

        it('should remain UNKNOWN without bitrate on 2.4 GHz', () => {
            const iwOutput = `Connected to aa:bb:cc:dd:ee:ff (on wlan0)
	freq: 2437
	signal: -65 dBm`;

            const result = parseIwLinkOutput(iwOutput);

            assert.strictEqual(result.generation, WIFI_GENERATIONS.UNKNOWN);
        });
    });
});

describe('getGenerationLabel', () => {
    it('should return "WiFi X" for known generations', () => {
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_1), 'WiFi 1');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_2), 'WiFi 2');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_3), 'WiFi 3');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_4), 'WiFi 4');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_5), 'WiFi 5');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_6), 'WiFi 6');
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.WIFI_7), 'WiFi 7');
    });

    it('should return "WiFi" for UNKNOWN', () => {
        assert.strictEqual(getGenerationLabel(WIFI_GENERATIONS.UNKNOWN), 'WiFi');
    });
});

describe('getGenerationDescription', () => {
    it('should return full description with IEEE standard', () => {
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_1), 'WiFi 1 (802.11b)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_2), 'WiFi 2 (802.11a)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_3), 'WiFi 3 (802.11g)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_4), 'WiFi 4 (802.11n)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_5), 'WiFi 5 (802.11ac)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_6), 'WiFi 6 (802.11ax)');
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.WIFI_7), 'WiFi 7 (802.11be)');
    });

    it('should return "WiFi" for UNKNOWN', () => {
        assert.strictEqual(getGenerationDescription(WIFI_GENERATIONS.UNKNOWN), 'WiFi');
    });
});

describe('getGenerationIconFilename', () => {
    it('should return PNG filename for WiFi 4-7', () => {
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_4), 'wifi-4.png');
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_5), 'wifi-5.png');
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_6), 'wifi-6.png');
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_7), 'wifi-7.png');
    });

    it('should return SVG filename for WiFi 1-3', () => {
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_1), 'wifi-1.svg');
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_2), 'wifi-2.svg');
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.WIFI_3), 'wifi-3.svg');
    });

    it('should return null for UNKNOWN', () => {
        assert.strictEqual(getGenerationIconFilename(WIFI_GENERATIONS.UNKNOWN), null);
    });
});

describe('IEEE_STANDARDS', () => {
    it('should map all generations to their IEEE standards', () => {
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_1], '802.11b');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_2], '802.11a');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_3], '802.11g');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_4], '802.11n');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_5], '802.11ac');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_6], '802.11ax');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.WIFI_7], '802.11be');
        assert.strictEqual(IEEE_STANDARDS[WIFI_GENERATIONS.UNKNOWN], 'Unknown');
    });
});

describe('GENERATION_CSS_CLASSES', () => {
    it('should map all generations to CSS classes', () => {
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_1], 'wifi-gen-1');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_2], 'wifi-gen-2');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_3], 'wifi-gen-3');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_4], 'wifi-gen-4');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_5], 'wifi-gen-5');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_6], 'wifi-gen-6');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.WIFI_7], 'wifi-gen-7');
        assert.strictEqual(GENERATION_CSS_CLASSES[WIFI_GENERATIONS.UNKNOWN], 'wifi-disconnected');
    });

    it('should use template literal type pattern', () => {
        const classes = Object.values(GENERATION_CSS_CLASSES);
        assert.ok(classes.includes('wifi-gen-1'));
        assert.ok(classes.includes('wifi-gen-2'));
        assert.ok(classes.includes('wifi-gen-3'));
        assert.ok(classes.includes('wifi-gen-4'));
        assert.ok(classes.includes('wifi-gen-5'));
        assert.ok(classes.includes('wifi-gen-6'));
        assert.ok(classes.includes('wifi-gen-7'));
        assert.ok(classes.includes('wifi-disconnected'));
    });
});

describe('parseIwScanDump', () => {
    it('should return an empty map for empty input', () => {
        const result = parseIwScanDump('');
        assert.strictEqual(result.size, 0);
    });

    it('should detect WiFi 6 via HE capabilities', () => {
        const output = `BSS ae:8b:a9:51:30:23(on wlp192s0) -- associated
\tlast seen: 340 ms ago
\tTSF: 123456789 usec (0d, 00:00:00)
\tfreq: 5220
\tbeacon interval: 100 TUs
\tcapability: ESS Privacy ShortSlotTime (0x0411)
\tsignal: -39.00 dBm
\tSSID: MyNetwork
\tHT capabilities:
\t\tCapabilities: 0x0963
\tHT operation:
\t\t * primary channel: 44
\tVHT capabilities:
\t\tVHT Capabilities (0x338b79b2):
\tVHT operation:
\t\t * channel width: 1 (80 MHz)
\tHE capabilities:
\t\tHE MAC Capabilities (0x000801185018):
\t\tHE PHY Capabilities (0x043c2e090f):`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 1);
        assert.strictEqual(result.get('ae:8b:a9:51:30:23'), WIFI_GENERATIONS.WIFI_6);
    });

    it('should detect WiFi 7 via EHT capabilities', () => {
        const output = `BSS 11:22:33:44:55:66(on wlan0)
\tfreq: 6115
\tsignal: -45.00 dBm
\tSSID: WiFi7Network
\tHT capabilities:
\t\tCapabilities: 0x0963
\tVHT capabilities:
\t\tVHT Capabilities (0x338b79b2):
\tHE capabilities:
\t\tHE MAC Capabilities (0x000801185018):
\tEHT capabilities:
\t\tEHT MAC Capabilities (0x0000):`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 1);
        assert.strictEqual(result.get('11:22:33:44:55:66'), WIFI_GENERATIONS.WIFI_7);
    });

    it('should detect WiFi 5 via VHT capabilities', () => {
        const output = `BSS aa:bb:cc:dd:ee:ff(on wlan0)
\tfreq: 5180
\tsignal: -55.00 dBm
\tSSID: AcNetwork
\tHT capabilities:
\t\tCapabilities: 0x0963
\tHT operation:
\t\t * primary channel: 36
\tVHT capabilities:
\t\tVHT Capabilities (0x338b79b2):
\tVHT operation:
\t\t * channel width: 1 (80 MHz)`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 1);
        assert.strictEqual(result.get('aa:bb:cc:dd:ee:ff'), WIFI_GENERATIONS.WIFI_5);
    });

    it('should detect WiFi 4 via HT capabilities only', () => {
        const output = `BSS 00:11:22:33:44:55(on wlan0)
\tfreq: 2437
\tsignal: -65.00 dBm
\tSSID: OldRouter
\tHT capabilities:
\t\tCapabilities: 0x0963
\tHT operation:
\t\t * primary channel: 6`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 1);
        assert.strictEqual(result.get('00:11:22:33:44:55'), WIFI_GENERATIONS.WIFI_4);
    });

    it('should return UNKNOWN for BSS without any capabilities', () => {
        const output = `BSS ff:ee:dd:cc:bb:aa(on wlan0)
\tfreq: 2412
\tsignal: -80.00 dBm
\tSSID: LegacyAP`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 1);
        assert.strictEqual(result.get('ff:ee:dd:cc:bb:aa'), WIFI_GENERATIONS.UNKNOWN);
    });

    it('should parse multiple BSS blocks', () => {
        const output = `BSS aa:bb:cc:dd:ee:01(on wlan0)
\tfreq: 5180
\tSSID: FastNetwork
\tHT capabilities:
\t\tCapabilities: 0x0963
\tVHT capabilities:
\t\tVHT Capabilities (0x338b79b2):
\tHE capabilities:
\t\tHE MAC Capabilities (0x000801185018):
BSS aa:bb:cc:dd:ee:02(on wlan0)
\tfreq: 2437
\tSSID: SlowNetwork
\tHT capabilities:
\t\tCapabilities: 0x0963
BSS aa:bb:cc:dd:ee:03(on wlan0)
\tfreq: 2412
\tSSID: LegacyNetwork`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.size, 3);
        assert.strictEqual(result.get('aa:bb:cc:dd:ee:01'), WIFI_GENERATIONS.WIFI_6);
        assert.strictEqual(result.get('aa:bb:cc:dd:ee:02'), WIFI_GENERATIONS.WIFI_4);
        assert.strictEqual(result.get('aa:bb:cc:dd:ee:03'), WIFI_GENERATIONS.UNKNOWN);
    });

    it('should normalize BSSID to lowercase', () => {
        const output = `BSS AA:BB:CC:DD:EE:FF(on wlan0)
\tfreq: 5180
\tSSID: UpperCaseNetwork
\tHE capabilities:
\t\tHE MAC Capabilities (0x000801185018):`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.get('aa:bb:cc:dd:ee:ff'), WIFI_GENERATIONS.WIFI_6);
    });

    it('should pick the highest generation when multiple capabilities present', () => {
        const output = `BSS aa:bb:cc:dd:ee:ff(on wlan0)
\tfreq: 5220
\tSSID: DualCapNetwork
\tHT capabilities:
\t\tCapabilities: 0x0963
\tHT operation:
\t\t * primary channel: 44
\tVHT capabilities:
\t\tVHT Capabilities (0x338b79b2):
\tHE capabilities:
\t\tHE MAC Capabilities (0x000801185018):`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.get('aa:bb:cc:dd:ee:ff'), WIFI_GENERATIONS.WIFI_6);
    });

    it('should detect WiFi 5 via VHT operation without VHT capabilities', () => {
        const output = `BSS aa:bb:cc:dd:ee:ff(on wlan0)
\tfreq: 5180
\tSSID: VhtOpOnly
\tHT capabilities:
\t\tCapabilities: 0x0963
\tVHT operation:
\t\t * channel width: 1 (80 MHz)`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.get('aa:bb:cc:dd:ee:ff'), WIFI_GENERATIONS.WIFI_5);
    });

    it('should detect WiFi 4 via HT operation without HT capabilities', () => {
        const output = `BSS aa:bb:cc:dd:ee:ff(on wlan0)
\tfreq: 2437
\tSSID: HtOpOnly
\tHT operation:
\t\t * primary channel: 6`;

        const result = parseIwScanDump(output);

        assert.strictEqual(result.get('aa:bb:cc:dd:ee:ff'), WIFI_GENERATIONS.WIFI_4);
    });
});

describe('getSignalQualityFromPercent', () => {
    it('should return Poor for 0%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(0)), 'Poor');
    });

    it('should return Poor for 19%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(19)), 'Poor');
    });

    it('should return Weak for 20%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(20)), 'Weak');
    });

    it('should return Fair for 40%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(40)), 'Fair');
    });

    it('should return Fair for 59%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(59)), 'Fair');
    });

    it('should return Good for 60%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(60)), 'Good');
    });

    it('should return Excellent for 80%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(80)), 'Excellent');
    });

    it('should return Excellent for 100%', () => {
        assert.strictEqual(getSignalQualityFromPercent(asSignalPercent(100)), 'Excellent');
    });
});

describe('getSpeedQuality', () => {
    it('should return Poor for 0 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(0)), 'Poor');
    });

    it('should return Poor for 19 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(19)), 'Poor');
    });

    it('should return Weak for 20 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(20)), 'Weak');
    });

    it('should return Weak for 49 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(49)), 'Weak');
    });

    it('should return OK for 50 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(50)), 'OK');
    });

    it('should return OK for 99 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(99)), 'OK');
    });

    it('should return Good for 100 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(100)), 'Good');
    });

    it('should return Good for 299 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(299)), 'Good');
    });

    it('should return VeryGood for 300 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(300)), 'VeryGood');
    });

    it('should return VeryGood for 999 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(999)), 'VeryGood');
    });

    it('should return Excellent for 1000 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(1000)), 'Excellent');
    });

    it('should return Excellent for 2400 Mbit/s', () => {
        assert.strictEqual(getSpeedQuality(asBitrateMbps(2400)), 'Excellent');
    });
});
