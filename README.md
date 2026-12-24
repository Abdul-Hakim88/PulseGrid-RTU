<div align="center">

# PulseGrid RTU

**A DIY Remote Telemetry Unit: measure AC and DC power, temperature and vibration, and switch loads from your phone.**

![Arduino Nano](https://img.shields.io/badge/Arduino-Nano-00979D?logo=arduino&logoColor=white)
![ESP32](https://img.shields.io/badge/ESP32-Wi--Fi-E7352C?logo=espressif&logoColor=white)
![Altium](https://img.shields.io/badge/PCB-Altium%20Designer-A5915F)
![App](https://img.shields.io/badge/App-Cordova-4CC2E4?logo=apachecordova&logoColor=white)

<img src="docs/images/device.jpg" alt="The assembled RTU" width="800">

</div>

## Overview

PulseGrid RTU is a small telemetry and control unit built on custom PCBs. An Arduino Nano takes the measurements, an ESP32 serves them over its own Wi-Fi hotspot, and a phone app shows live data, keeps history and controls two relays. The core monitoring works without internet.

## Features

- AC voltage, current, frequency and power factor
- DC voltage and current
- Temperature (NTC) and vibration (piezo) with an event log
- Two relay outputs with acknowledgement
- Live trends, history and Excel export
- Protection limits and drag-and-drop block logic
- Offline rule-based assistant, plus an optional online one (Gemini)

## Architecture

```mermaid
flowchart LR
    S[Sensors] --> N[Arduino Nano]
    N <-->|UART 9600 via level shifter| E[ESP32]
    E <-->|Wi-Fi, HTTP JSON| A[Phone app]
    N --> R[2 relays]
```

## Hardware

| Part | Role |
|---|---|
| Arduino Nano | Measurement and relay driving |
| ESP32 DevKit V1 | Hotspot and HTTP API |
| ZMPT101B | AC voltage sensing |
| ZMCT103C | AC current sensing (5 A) |
| 0.1 Ω shunt and resistor front end | DC current and voltage sensing |
| 10 kΩ NTC (β = 3950) | Temperature |
| Piezo disc | Vibration |
| 2-channel 5 V relay module (active low) | Load switching |
| 4-channel logic level converter | 5 V to 3.3 V UART |

### Pin map

| Nano | Function | Nano | Function |
|---|---|---|---|
| A0 | AC voltage | D2 | Frequency input |
| A1 | AC current | D5 | Relay 1 |
| A2 | DC voltage | D6 | Relay 2 |
| A3 | DC current | D8 (RX) | From ESP32 GPIO17 |
| A4 | Piezo | D9 (TX) | To ESP32 GPIO16 |
| A5 | NTC | | |

## PCBs

| ESP32 and level shifter | Output and frequency board |
|---|---|
| <img src="docs/images/pcb-esp32.png" alt="ESP32 board" width="400"> | <img src="docs/images/pcb-output.png" alt="Output board" width="400"> |
| **DC sensors board** | **3-phase test source** |
| <img src="docs/images/pcb-sensors.png" alt="DC sensors board" width="400"> | <img src="docs/images/pcb-3phase.png" alt="3-phase generator" width="400"> |

The 3-phase source is a companion board with its own repository: [3-Phase PWM Sine Generator](https://github.com/Abdul-Hakim88/3-Phase-PWM-Sine-Generator-Board). Set it to 50 Hz when measuring it with the RTU.

<details>
<summary><b>Schematics</b></summary>

### Output and frequency board
![Output board schematic](docs/images/sch-output.png)

### ESP32 and level shifter
![ESP32 schematic](docs/images/sch-esp32.png)

### DC sensors board
![DC sensors schematic](docs/images/sch-sensors.png)

</details>

## Firmware

### Arduino Nano

The Nano only measures and switches. It applies no thresholds or protection logic.

| Quantity | Method |
|---|---|
| AC voltage and current | 100 samples at 200 µs intervals (one 50 Hz cycle), then a single-bin DFT on the fundamental |
| Current filtering | Of the last 3 readings, takes the closest pair and keeps the smaller value |
| DC voltage | 3-sample average, `23 × V_adc − 60`, values under 1 V reported as 0 |
| DC current | `(V_adc − 2.482) × 2000` mA |
| Frequency | High plus low pulse time on D2; periods over 25 ms (below 40 Hz) report 0 |
| Temperature | NTC beta equation (10 kΩ at 25 °C, β = 3950) |
| Power factor | P / S over a 200 ms voltage and current window, with offset correction, limited to −1..1 |
| Vibration | 100 samples over about 20 ms on A4, giving the mean and peak-to-peak |

- AC voltage, frequency and power factor are reported as 0 when the AC voltage reads below 1 V.
- The filtered current needs 3 loops after boot before it shows a value.
- Both relays start OFF. Relay commands are checked once per loop, and each valid one is acknowledged.
- The link uses `SoftwareSerial` on D8 and D9 at 9600 8N1.

### ESP32

The ESP32 bridges the Nano and the app.

- Starts the `RTU-ESP32` hotspot, and can also join a router if `STA_SSID` and `STA_PASS` are set.
- Verifies the checksum of every line and drops invalid ones.
- Accepts 9-field frames, and 7-field frames from older firmware without vibration data.
- Marks data as stale (`fresh: false`) after 3 s without a valid frame.
- Waits 250 ms for a relay acknowledgement and retries once.
- Saves the AC/DC mode in flash, so it survives a reboot.

Example `/api/data` response (illustrative values):

```json
{
  "mode": 1, "modeName": "AC", "fresh": true, "ageMs": 120, "seq": 482,
  "v": 220.400, "i_mA": 410.000, "p_W": 90.3640, "f_Hz": 50.00,
  "acV": 220.40, "acI_mA": 410.000, "dcV": 12.100, "freq": 50.00,
  "dcI_mA": 250.000, "t_C": 27.50,
  "pf": 0.870, "pz": 28.0, "pz_ptp": 35
}
```

`v`, `i_mA`, `p_W` and `f_Hz` follow the selected mode. In AC mode `p_W` is V × I, which is apparent power (VA); multiply by `pf` for real power.

Example `/api/relay` response:

```json
{"ch1":{"req":1,"conf":1,"ackAgeMs":340},"ch2":{"req":0,"conf":0,"ackAgeMs":0}}
```

`req` is the last state requested and `conf` is the last state the Nano confirmed.

## Getting started

1. Wire the boards according to the schematics and pin map. Keep all grounds common.
2. Flash `rtu_uno.ino` to the Nano.
3. Install the ESP32 board package and flash `rtu_esp32.ino`. Check the serial monitor at 115200 for `frame #` lines.
4. Build the app:
   ```bash
   cordova platform add android
   cordova build android
   ```
5. Join the Wi-Fi network `RTU-ESP32` (password `12345678`, change it in the firmware) and open the app. The ESP32 is at `192.168.4.1`.

No hardware yet? The app has a demo mode.

## API

| Endpoint | Description |
|---|---|
| `GET /api/data` | Latest readings |
| `GET /api/mode?set=1\|2` | Select AC (1) or DC (2) view |
| `GET /api/relay` | Relay states |
| `GET /api/relay?ch=1&set=1` | Switch a relay (`ch` 1 or 2, `set` 0 or 1) |
| `GET /cmd?c=A\|D\|?` | Select AC or DC, or read, with one character |

### Serial protocol

ASCII lines with a two-digit hex XOR checksum:

```
Nano  -> ESP32   $acV,acI,dcV,freq,dcI,temp,PF,pz,ptp*CS
ESP32 -> Nano    #R<ch><state>*CS
Nano  -> ESP32   #A<ch><state>*CS
```

## Repository layout

```
firmware/rtu_uno/rtu_uno.ino
firmware/rtu_esp32/rtu_esp32.ino
app/www/            index.html, css/, js/
hardware/           Altium projects
docs/images/
```

## Calibration and limitations

- Calibrate every channel against a multimeter before trusting the readings. Check the DC current scale factor against your shunt and amplifier gain.
- AC measurements assume a 50 Hz supply.
- Block logic and protection run on the phone. They stop if the app disconnects, and the relays keep their last state. Do not rely on them as safety protection.

## Safety

This project can be connected to hazardous voltages. It is an educational prototype and is not certified. Use an insulating enclosure, fuse the inputs, respect isolation distances and never touch the circuit while it is powered.

## Team
Ahmed Abdulhakim (Hardware Design & Implementaion)

Abdelrahman Abdellatif & Ahmed Salah (AI & Application)

Ahmed Elsayed , Abdullah Mohammed , Mostafa Nashaat (Hardware & Firmware)

<!-- Add names and roles -->

## License

<!-- Add a LICENSE file, for example MIT, and name it here -->
