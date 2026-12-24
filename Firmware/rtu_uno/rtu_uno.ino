/* ===========================================================================
   RTU Monitor  —  Arduino Uno / Nano  (full merged sketch + piezo vibration)
   ---------------------------------------------------------------------------
   The measurement code below is taken VERBATIM from the project's "all_in_all"
   source: the DFT (N=100, 200 us samples), the VOLT_SCALE / CURRENT_SCALE
   macros (no added parentheses), the 3-sample "closest pair" current filter,
   dc_volt = 23*(analogRead*5/1023.0)-60, and freq = 1000.0/(time/1000.0) are
   all UNCHANGED. The three delay(50) calls keep their original positions.
   Only the Serial.print debug lines were removed and replaced by a framed
   send to the ESP32.

   POWER FACTOR ("Aldeeeeeesha code", from the project's "RTU uno" source):
     the 200 ms V x I window over the SAME A0/A1 signals, EXACTLY as written
     there — WINDOW_US = 200000, kV = kI = 1.0, P = kV*kI*P_c - 1.8,
     S = (Vrms*Irms - 5.1)*0.8, small values zeroed, PF = constrain(P/S).
     measurePF() returns only PF; P and S stay local to the function. PF and
     freq are gated to 0 when there is no AC voltage (abs(voltRMS) < 1),
     exactly as in that source.

   PIEZO VIBRATION (merged from the project's "piezo" test sketch):
     a 100-sample x 200 us burst (20 ms) on A4 right before each frame —
     the same measurement the standalone sketch makes (300 x 100 us every
     ~1.3 s), just paced with the RTU frame. Two numbers join the frame:
       pz  = burst mean        (the level the sensor sits at)
       ptp = burst peak-to-peak (the vibration level; 0-4 idle,
                                10-130 running, >= 150 spike event)
     Measured behaviour (from the project's test sessions): constant pz
     with flat ptp = no device / device off; oscillating ptp with a slowly
     wandering pz = device running normally; a jump of pz or a ptp burst
     of ~150+ counts = an event (mount, knock, inrush). The MCU stays a
     dumb sensor — no thresholds here; the app classifies idle / running /
     event, keeps the event log and can react with block rules.
     The loop period grows by ~20 ms per frame.

   The relay link rides on the same SoftwareSerial port:
       Nano D8 (RX) <- ESP32 GPIO17 (TX)   (relay commands)
       Nano D9 (TX) -> ESP32 GPIO16 (RX)   (sensor frames + relay acks)

   Relay channels (active-low module):
       D5 = channel 1     D6 = channel 2
       LOW = ON, HIGH = OFF.   Boot state: both OFF (pins HIGH).

   Wire format (XOR checksum, 2 hex digits, over the bytes between the marker
   and '*'):
       Nano -> ESP sensor frame : $acV,acI,dcV,freq,dcI,temp,PF,pz,ptp*CS\n
       Nano -> ESP relay ack    : #A<ch><state>*CS\n
       ESP  -> Nano relay cmd   : #R<ch><state>*CS\n   (ch=1|2, state=0|1)
   =========================================================================== */

#include <SoftwareSerial.h>
#include <math.h>

// ---- ESP32 link ----
SoftwareSerial link(8, 9);   // RX=D8, TX=D9, 9600 8N1

// ---- relays (active-low) ----
const uint8_t RELAY1_PIN = 5;
const uint8_t RELAY2_PIN = 6;
#define RELAY_ON  LOW
#define RELAY_OFF HIGH

/* ==================== MEASUREMENT CODE (unchanged) ==================== */
const int N = 100;
const int VOLT_PIN = A0;
const int CURRENT_PIN = A1;
const int DC_PIN = A2;
const int DC_CURRENT_PIN = A3;
const byte SIGNAL_PIN = 2;

const float PI_F = 3.14159265359;
int k = 1;

#define VOLT_SCALE 24/0.3
#define CURRENT_SCALE 2.8284*1000

float samples[N];

float previousReading1 = 0;
float previousReading2 = 0;
int readingCount = 0;

float dc_volt = 0;
float dc_current_mA = 0;

long int time;
float freq;

// holds the most recent filtered current; the 3-sample filter only produces a
// value once readingCount >= 3, so the first couple of frames send 0.
float lastCurrent = 0;
float readAverageDCVoltage() {
  float sum = 0;

  for (int i = 0; i < 3; i++) {
    sum += analogRead(DC_PIN);
    delay(5);
  }

  float averageADC = sum / 3.0;

  return 23 * (averageADC * 5 / 1023.0) - 60;
}

float calculateMagnitude(int k, int pin) {

  for (int n = 0; n < N; n++) {
    unsigned long startTime = micros();

    samples[n] = analogRead(pin);

    while (micros() - startTime < 200);
  }

  float realPart = 0;
  float imagPart = 0;

  for (int n = 0; n < N; n++) {

    float angle = 2.0 * PI_F * k * n / N;

    realPart += samples[n] * cos(angle);
    imagPart -= samples[n] * sin(angle);
  }

  float magnitude = (2.0*(k!=0)+1*(k==0)) * sqrt(
    realPart * realPart +
    imagPart * imagPart
  ) / N;

  return magnitude;
}
/* ==================== END MEASUREMENT CODE =========================== */

// Aldeeeeeesha code
/* ==================== PF MEASUREMENT (from PF code) ================== */
const int PIN_V = A0; // Aldeeeeeesha code
const int PIN_I = A1; // Aldeeeeeesha code
const unsigned long WINDOW_US = 200000UL; // Aldeeeeeesha code

float kV = 1.0; // Aldeeeeeesha code
float kI = 1.0; // Aldeeeeeesha code

float measurePF() { // Aldeeeeeesha code
  long sV = 0, sI = 0, sVV = 0, sII = 0, sVI = 0;
  long n = 0;

  unsigned long t0 = micros();

  while (micros() - t0 < WINDOW_US) {
    int v = analogRead(PIN_V) - 512;
    int i = analogRead(PIN_I) - 512;

    sV  += v;
    sI  += i;
    sVV += (long)v * v;
    sII += (long)i * i;
    sVI += (long)v * i;

    n++;
  }

  float mV = (float)sV / n;
  float mI = (float)sI / n;

  float Vrms_c = sqrt(max(0.0f, (float)sVV / n - mV * mV));
  float Irms_c = sqrt(max(0.0f, (float)sII / n - mI * mI));
  float P_c = (float)sVI / n - mV * mI;

  float Vrms = kV * Vrms_c;
  float Irms = kI * Irms_c;

  float P = kV * kI * P_c - 1.8;
  float S = (Vrms * Irms - 5.1)*0.8;

  // Correct negative or very small values
  if (P < 0.1) {
    P = 0;
  }

  if (S < 0.1) {
    S = 0;
  }

  float PF = (S > 0) ? constrain(P / S, -1.0, 1.0) : 0;

  return PF;
}
// Aldeeeeeesha code
/* ==================== END PF MEASUREMENT ============================= */

/* ==================== PIEZO VIBRATION CODE (from "piezo") ============ */
// Same measurement idea as the standalone test sketch (A4, timed burst),
// paced to the frame: 100 samples x 200 us = 20 ms per frame. Returns the
// burst mean and peak-to-peak; no thresholds on the MCU.
const int PIEZO_PIN = A4;
const int PZ_N = 100;

void readPiezo(float &pzMean, int &pzPtp) {
  int mn = 1023, mx = 0;
  long sum = 0;

  for (int i = 0; i < PZ_N; i++) {
    unsigned long t0 = micros();
    int v = analogRead(PIEZO_PIN);
    if (v < mn) mn = v;
    if (v > mx) mx = v;
    sum += v;
    while (micros() - t0 < 200);
  }

  pzMean = (float)sum / PZ_N;
  pzPtp = mx - mn;
}
/* ==================== END PIEZO VIBRATION CODE ======================= */

// ---- frame send: $acV,acI,dcV,freq,dcI,temp,PF,pz,ptp*CS ----
void addValue(char *body, size_t size, float v, uint8_t decimals, bool first) {
  char tmp[16];
  dtostrf(v, 1, decimals, tmp);
  if (!first) strncat(body, ",", size - strlen(body) - 1);
  strncat(body, tmp, size - strlen(body) - 1);
}

void sendFrame(float acV, float acI, float dcV, float f, float dcI, float temp, float PF, float pz, float ptp) { // Aldeeeeeesha code + piezo
  // The freq formula yields +inf when there is no signal (1000/0). inf cannot
  // be carried in a CSV float field, so report 0.0 instead. This only affects
  // the no-signal case; with a real signal freq is sent exactly as computed.
  if (isinf(f) || isnan(f)) f = 0.0;
  char body[96];
  body[0] = '\0';
  addValue(body, sizeof(body), acV, 2, true);
  addValue(body, sizeof(body), acI, 3, false);
  addValue(body, sizeof(body), dcV, 2, false);
  addValue(body, sizeof(body), f,   2, false);
  addValue(body, sizeof(body), dcI, 3, false);
  addValue(body, sizeof(body), temp, 2, false);
  addValue(body, sizeof(body), PF, 3, false); // Aldeeeeeesha code
  addValue(body, sizeof(body), pz, 1, false); // piezo burst mean
  addValue(body, sizeof(body), ptp, 0, false); // piezo peak-to-peak (vibration level)

  uint8_t cs = 0;
  for (char *p = body; *p; p++) cs ^= *p;

  link.print('$');
  link.print(body);
  link.print('*');
  if (cs < 16) link.print('0');
  link.println(cs, HEX);
}

// ---- relay command parse / apply / ack ----
char cmdBuf[40];
uint8_t cmdLen = 0;

void applyRelay(uint8_t ch, uint8_t state) {
  uint8_t pin = (ch == 1) ? RELAY1_PIN : RELAY2_PIN;
  digitalWrite(pin, state ? RELAY_ON : RELAY_OFF);
}

void sendAck(uint8_t ch, uint8_t state) {
  char body[4] = { 'A', (char)('0' + ch), (char)('0' + state), '\0' };
  uint8_t cs = 0;
  for (char *p = body; *p; p++) cs ^= (uint8_t)*p;
  link.print('#');
  link.print(body);
  link.print('*');
  if (cs < 16) link.print('0');
  link.println(cs, HEX);
}

bool parseCommand(const char *line, uint8_t &ch, uint8_t &state) {
  size_t len = strlen(line);
  if (len < 7 || line[0] != '#' || line[1] != 'R') return false;
  const char *star = strchr(line, '*');
  if (!star) return false;
  if (len < (size_t)(star - line) + 3) return false;   // need 2 hex digits
  uint8_t cs = 0;
  for (const char *p = line + 1; p < star; p++) cs ^= (uint8_t)*p;
  char hex[3] = { star[1], star[2], '\0' };
  uint8_t rxCs = (uint8_t)strtol(hex, NULL, 16);
  if (cs != rxCs) return false;
  ch = line[2] - '0';
  state = line[3] - '0';
  return (ch == 1 || ch == 2) && (state == 0 || state == 1);
}

// Drain any relay commands that arrived since the last loop tick.
void relayCheck() {
  while (link.available()) {
    char c = link.read();
    if (c == '\r') continue;
    if (c == '\n') {
      cmdBuf[cmdLen] = '\0';
      uint8_t ch, state;
      if (parseCommand(cmdBuf, ch, state)) {
        applyRelay(ch, state);
        sendAck(ch, state);
      }
      cmdLen = 0;
    } else {
      if (cmdLen < sizeof(cmdBuf) - 1) cmdBuf[cmdLen++] = c;
      else cmdLen = 0;            // overflow: garbage, restart
    }
  }
}

// ---- setup / loop ----
void setup() {
  link.begin(9600);

  pinMode(DC_PIN, 0);
  pinMode(DC_CURRENT_PIN, INPUT);
  pinMode(SIGNAL_PIN, INPUT);
  pinMode(A0, 0);
  pinMode(A1, 0);
  pinMode(A4, 0);   // piezo vibration input
  pinMode(A5,0);
  pinMode(RELAY1_PIN, OUTPUT);
  pinMode(RELAY2_PIN, OUTPUT);
  digitalWrite(RELAY1_PIN, RELAY_OFF);   // boot-safe (active-low)
  digitalWrite(RELAY2_PIN, RELAY_OFF);
}

void loop() {

  relayCheck();   // process any relay commands at the top of each loop

  float voltMagnitude = calculateMagnitude(k, VOLT_PIN);
  float voltRMS = voltMagnitude * (5 / 1023.0) * VOLT_SCALE * 0.707 - 1;

  float magnitude = calculateMagnitude(k, CURRENT_PIN);

  float currentReading =
    magnitude * (5.0 / 1023.0) * CURRENT_SCALE * 0.707;

  readingCount++;

  if (readingCount < 3) {

    previousReading2 = previousReading1;
    previousReading1 = currentReading;

  }

  else {

    float a = previousReading2;
    float b = previousReading1;
    float c = currentReading;

    float outputReading;

    float ab = abs(a - b);
    float ac = abs(a - c);
    float bc = abs(b - c);

    if (ab <= ac && ab <= bc) {

      outputReading = min(a, b);

    }
    else if (ac <= ab && ac <= bc) {

      outputReading = min(a, c);

    }
    else {

      outputReading = min(b, c);

    }

    lastCurrent = outputReading;

    previousReading2 = previousReading1;
    previousReading1 = currentReading;
  }

  delay(50);

 // dc_volt = 23 * (analogRead(DC_PIN) * 5 / 1023.0) - 60;
 if (abs(readAverageDCVoltage())>=1) dc_volt = readAverageDCVoltage();
 else dc_volt = 0;
  dc_current_mA = (analogRead(DC_CURRENT_PIN) * 5 / 1023.0 - 2.482) * 2*1000;

  delay(50);

  time = pulseIn(2, 1) + pulseIn(2, 0);
  if (time > 25000) time = 0;
  freq = 1000.0 / (time / 1000.0);

  delay(50);
  float V_temp = analogRead(A5) * (5.0 / 1023.0);

  float R_temp = 5000.0 * V_temp / (5.0 - V_temp);

  float temp = 1.0 / (1.0 / 298.15 +
             log(R_temp / 10000.0) / 3950.0) - 273.15;


  float PF = measurePF(); // Aldeeeeeesha code

  /* ---- piezo burst (merged from "piezo", 20 ms on A4) ---- */
  float pzMean = 0;
  int pzPtp = 0;
  readPiezo(pzMean, pzPtp);

  sendFrame(voltRMS*(abs(voltRMS)>=1), lastCurrent, dc_volt, freq*(abs(voltRMS)>=1), dc_current_mA,temp, PF*(abs(voltRMS)>=1), pzMean, (float)pzPtp); // Aldeeeeeesha code + piezo
}