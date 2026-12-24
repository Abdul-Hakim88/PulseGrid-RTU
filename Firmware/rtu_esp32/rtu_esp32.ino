/* ===========================================================================
   RTU Monitor  —  ESP32  (full merged sketch + piezo vibration)
   ---------------------------------------------------------------------------
   One ESP32 does three jobs:
     1. receives sensor frames + relay acks from the Uno over Serial2
     2. hosts the Wi-Fi hotspot + HTTP API for the phone app
     3. forwards relay commands from the app to the Uno

   Wiring (unchanged):
       GPIO16 (RX2) <- level shifter <- Uno D9 (TX)
       GPIO17 (TX2) -> level shifter -> Uno D8 (RX)
       9600 8N1

   Wi-Fi AP:  RTU-ESP32  /  12345678      IP 192.168.4.1
   (Optional STA: fill STA_SSID / STA_PASS to also join a router.)

   HTTP API (JSON, CORS open):
       GET /api/data               -> readings + current mode
       GET /api/mode?set=1|2       -> select mode (1 AC, 2 DC) [display only]
       GET /cmd?c=A|D|?            -> one-character mode select / read
       GET /api/relay              -> relay states {ch1:{req,conf,ackAgeMs},...}
       GET /api/relay?ch=1&set=1|0 -> drive relay 1 or 2 ON/OFF (waits for ack)

   Uno frame (9 values):    $acV,acI,dcV,freq,dcI,temp,PF,pz,ptp*CS
     acV  = AC RMS volts           acI = AC RMS milliamps
     dcV  = DC volts (averaged)    dcI = DC milliamps
     freq = mains Hz               temp = NTC temperature, Celsius
     PF   = power factor, -1..+1 (measured on the Uno; 0 when no AC voltage)
     pz   = piezo burst mean on A4  (ADC counts, the level it sits at)
     ptp  = piezo burst peak-to-peak (vibration level; 0-4 idle,
            10-130 running, >= 150 spike event — classified in the app)
   A 7-value frame from an older Uno (no pz / ptp) is still accepted; pz and
   pz_ptp are then left out of the JSON and the app shows "not measured".
   (The raw P / S JSON fields of the old sketch were removed: they were
   never filled by the 7-field frame — always 0 — and no app read them.)
   Uno relay ack:           #A<ch><state>*CS
   ESP  relay command:      #R<ch><state>*CS
   NOTE: the ESP32 firmware ignores frames it cannot parse — an Uno still
   running the old 6-field sketch keeps this ESP's last-known values; both
   boards must be re-flashed together.
   =========================================================================== */

#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>

// ---- Uno link ----
struct Measurements {
  float acV = 0, acI = 0;   // AC RMS volts, AC RMS milliamps
  float dcV = 0;            // DC volts (averaged on the Uno)
  float freq = 0;           // Hz (mains, D2)
  float dcI = 0;            // DC milliamps
  float temp = 0;           // NTC temperature, degrees Celsius
  float pf = 0;            // power factor, -1..+1 (measured on the Uno)
  float pz = 0;            // piezo burst mean, ADC counts
  int pzPtp = 0;           // piezo burst peak-to-peak = vibration level
  bool pzValid = false;    // true after the first 9-field frame
};
Measurements meas;
String rxBuf;               // one line from the Uno ($ frame or #A ack)

// ---- Wi-Fi ----
static const char *AP_SSID  = "RTU-ESP32";
static const char *AP_PASS  = "12345678";   // min 8 chars
static const char *STA_SSID = "";           // optional router join
static const char *STA_PASS = "";

#define RTU_MODE_AC 1
#define RTU_MODE_DC 2

WebServer server(80);
Preferences prefs;
uint8_t mode = RTU_MODE_AC;
unsigned long lastFrameMs = 0;
unsigned long frameCount = 0;

// ---- relay state ----
uint8_t  reqState[2]  = { 0, 0 };           // what the ESP last sent
uint8_t  confState[2] = { 0, 0 };           // last state acked by the Uno
unsigned long lastAckMs[2] = { 0, 0 };
const unsigned long ACK_WAIT_MS = 250;      // per attempt, see handleRelay

// ===================== parsing =====================
// $acV,acI,dcV,freq,dcI,temp,PF,pz,ptp*CS  -> 9 values
// (a 7-value frame from an older Uno — no pz / ptp — is also accepted:
//  sscanf stops at 7, pz / pzPtp keep their last values and pzValid
//  stays false, so the JSON simply omits the vibration fields)
bool parseFrame(const String &line, Measurements &m) {
  if (line.length() < 8 || line[0] != '$') return false;
  int star = line.indexOf('*');
  if (star < 0 || star + 3 > (int)line.length()) return false;

  String body = line.substring(1, star);
  uint8_t cs = 0;
  for (size_t i = 0; i < body.length(); i++) cs ^= body[i];
  uint8_t rxCs = (uint8_t)strtol(line.substring(star + 1, star + 3).c_str(), NULL, 16);
  if (cs != rxCs) return false;

  int n = sscanf(body.c_str(), "%f,%f,%f,%f,%f,%f,%f,%f,%d",
                 &m.acV, &m.acI, &m.dcV, &m.freq, &m.dcI, &m.temp,
                 &m.pf, &m.pz, &m.pzPtp);
  if (n == 9) m.pzValid = true;
  return n == 7 || n == 9;
}

// #A<ch><state>*CS  -> ch + state
bool parseAck(const String &line, uint8_t &ch, uint8_t &st) {
  if (line.length() < 7 || line[0] != '#' || line[1] != 'A') return false;
  int star = line.indexOf('*');
  if (star < 0 || star + 3 > (int)line.length()) return false;

  uint8_t cs = 0;
  for (int i = 1; i < star; i++) cs ^= (uint8_t)line[i];
  uint8_t rxCs = (uint8_t)strtol(line.substring(star + 1, star + 3).c_str(), NULL, 16);
  if (cs != rxCs) return false;

  ch = line[2] - '0';
  st = line[3] - '0';
  return (ch == 1 || ch == 2) && (st == 0 || st == 1);
}

// Read everything the Uno has sent; route each line by its first char.
void receiveFromUno() {
  while (Serial2.available()) {
    char c = Serial2.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (rxBuf.length() > 0) {
        if (rxBuf[0] == '$') {
          if (parseFrame(rxBuf, meas)) {
            lastFrameMs = millis();
            frameCount++;
            String pzDbg = meas.pzValid
              ? String("  pz=") + String(meas.pz, 1) + " ptp=" + String(meas.pzPtp)
              : String("");
            Serial.printf("frame #%lu  acV=%.2f  acI=%.0f mA  dcV=%.2f  "
                           "f=%.2f  dcI=%.0f mA  T=%.2f C  PF=%.3f%s\n",
                          frameCount, meas.acV, meas.acI, meas.dcV,
                          meas.freq, meas.dcI, meas.temp, meas.pf,
                          pzDbg.c_str());
          }
        } else if (rxBuf[0] == '#') {
          uint8_t ch, st;
          if (parseAck(rxBuf, ch, st)) {
            confState[ch - 1] = st;
            lastAckMs[ch - 1] = millis();
          }
        }
      }
      rxBuf = "";
    } else {
      if (rxBuf.length() < 96) rxBuf += c;
      else rxBuf = "";            // too long: garbage, restart
    }
  }
}

// ===================== relay command =====================
void sendRelayCmd(uint8_t ch, uint8_t st) {
  char body[4] = { 'R', (char)('0' + ch), (char)('0' + st), '\0' };
  uint8_t cs = 0;
  for (int i = 0; i < 3; i++) cs ^= (uint8_t)body[i];

  Serial2.print('#');
  Serial2.print(body);
  Serial2.print('*');
  if (cs < 16) Serial2.print('0');
  Serial2.println(cs, HEX);

  reqState[ch - 1] = st;
  Serial.printf("-> Uno: relay %u = %u\n", ch, st);
}

// block briefly to let an ack come back (also keeps sensor frames flowing)
void drainFor(unsigned long ms) {
  unsigned long t0 = millis();
  while (millis() - t0 < ms) receiveFromUno();
}

// ===================== JSON =====================
String dataJson() {
  bool fresh = (frameCount > 0) && (millis() - lastFrameMs < 3000);
  float v = 0, iMa = 0, p = 0, f = 0;
  const char *name = "AC";
  if (mode == RTU_MODE_AC) {
    v = meas.acV; iMa = meas.acI; f = meas.freq; p = v * (iMa / 1000.0f);
  } else {                        // DC: real DC voltage + real DC current
    name = "DC";
    v = meas.dcV; iMa = meas.dcI; p = v * (iMa / 1000.0f); f = 0;
  }
  // vibration fields only when the Uno actually sent them (9-field frame)
  String pzJson = "";
  if (meas.pzValid) {
    char tb[48];
    snprintf(tb, sizeof(tb), ",\"pz\":%.1f,\"pz_ptp\":%d", meas.pz, meas.pzPtp);
    pzJson = tb;
  }

  char b[512];
  snprintf(b, sizeof(b),
    "{\"mode\":%u,\"modeName\":\"%s\",\"fresh\":%s,\"ageMs\":%lu,\"seq\":%lu,"
    "\"v\":%.3f,\"i_mA\":%.3f,\"p_W\":%.4f,\"f_Hz\":%.2f,"
    "\"acV\":%.2f,\"acI_mA\":%.3f,\"dcV\":%.3f,\"freq\":%.2f,"
    "\"dcI_mA\":%.3f,\"t_C\":%.2f,"
    "\"pf\":%.3f%s}",
    mode, name, fresh ? "true" : "false",
    frameCount ? (unsigned long)(millis() - lastFrameMs) : 0UL, frameCount,
    v, iMa, p, f,
    meas.acV, meas.acI, meas.dcV, meas.freq,
    meas.dcI, meas.temp,
    meas.pf, pzJson.c_str());
  return String(b);
}

String relayJson() {
  char b[260];
  snprintf(b, sizeof(b),
    "{\"ch1\":{\"req\":%u,\"conf\":%u,\"ackAgeMs\":%lu},"
    "\"ch2\":{\"req\":%u,\"conf\":%u,\"ackAgeMs\":%lu}}",
    reqState[0], confState[0],
    lastAckMs[0] ? (unsigned long)(millis() - lastAckMs[0]) : 0UL,
    reqState[1], confState[1],
    lastAckMs[1] ? (unsigned long)(millis() - lastAckMs[1]) : 0UL);
  return String(b);
}

void replyData() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", dataJson());
}
void replyRelay() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", relayJson());
}

// ===================== HTTP handlers =====================
void handleData() { replyData(); }

void handleMode() {
  if (server.hasArg("set")) {
    uint8_t m = (uint8_t)server.arg("set").toInt();
    if (m == 1 || m == 2) { mode = m; prefs.putUChar("mode", m); }
  }
  replyData();
}

void handleCmd() {
  if (server.hasArg("c") && server.arg("c").length() > 0) {
    char c = server.arg("c")[0];
    if (c == 'A' || c == 'a') { mode = RTU_MODE_AC; prefs.putUChar("mode", mode); }
    else if (c == 'D' || c == 'd') { mode = RTU_MODE_DC; prefs.putUChar("mode", mode); }
    // '?' (or anything else) just reads
  }
  replyData();
}

void handleRelay() {
  if (server.hasArg("ch") && server.hasArg("set")) {
    uint8_t ch = (uint8_t)server.arg("ch").toInt();
    uint8_t st = (uint8_t)server.arg("set").toInt();
    if ((ch == 1 || ch == 2) && (st == 0 || st == 1)) {
      sendRelayCmd(ch, st);
      drainFor(ACK_WAIT_MS);                         // wait for the Uno's ack
      if (confState[ch - 1] != st) {                 // lost (Uno was busy TX)?
        sendRelayCmd(ch, st);                        // retry once
        drainFor(ACK_WAIT_MS);
      }
    }
  }
  replyRelay();
}

void handleNotFound() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(404, "text/plain",
    "RTU ESP32: /api/data, /api/mode?set=1|2, /cmd?c=A|D|?, /api/relay?ch=1|2&set=0|1");
}

// ===================== setup / loop =====================
void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);   // RX=16, TX=17

  prefs.begin("rtu", false);
  uint8_t m = prefs.getUChar("mode", RTU_MODE_AC);
  if (m == 1 || m == 2) mode = m;             // old installs with mode 3 -> AC

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SSID, AP_PASS);
  if (STA_SSID[0] != '\0') WiFi.begin(STA_SSID, STA_PASS);

  server.on("/api/data",  HTTP_GET, handleData);
  server.on("/api/mode",  HTTP_GET, handleMode);
  server.on("/cmd",       HTTP_GET, handleCmd);
  server.on("/api/relay", HTTP_GET, handleRelay);
  server.onNotFound(handleNotFound);
  server.begin();

  Serial.print("RTU AP: ");
  Serial.print(AP_SSID);
  Serial.print("  IP: ");
  Serial.println(WiFi.softAPIP());
}

void loop() {
  server.handleClient();
  receiveFromUno();          // keep meas + confState fresh every loop
}
