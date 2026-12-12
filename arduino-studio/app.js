(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const DIGITAL_PINS = Array.from({ length: 12 }, (_, index) => index + 2);
  const PWM_PINS = [3, 5, 6, 9, 10, 11];
  const ANALOG_PINS = ["A0", "A1", "A2", "A3", "A4", "A5"];
  const USB_SERIAL_FILTERS = [
    { usbVendorId: 0x2341 }, // Arduino LLC
    { usbVendorId: 0x2A03 }, // Arduino.org
    { usbVendorId: 0x1A86 }, // CH340/CH341
    { usbVendorId: 0x0403 }, // FTDI
    { usbVendorId: 0x10C4 }  // CP210x
  ];
  const STORAGE_KEY = "onemaker-arduino-studio-autosave-v1";
  const SIDE_PANEL_KEY = "onemaker-arduino-studio-side-collapsed";
  const RUNTIME_VERSION = "1.1.14";
  const EEPROM_PROGRAM_LIMIT = 1015;
  const MEGA_RUNTIME_VERSION = "1.2.0";
  const MEGA_PROGRAM_LIMIT = 4087;
  const isMega = () => $("#boardType")?.value === "mega";
  const programLimit = () => isMega() ? MEGA_PROGRAM_LIMIT : EEPROM_PROGRAM_LIMIT;
  const expectedRuntimeVersion = () => isMega() ? MEGA_RUNTIME_VERSION : RUNTIME_VERSION;
  const neoChannels = Array.from({ length: 7 }, (_, i) => [String(i + 1), String(i + 1)]);
  const LIVE_LOOP_DELAY_MS = 16;
  const EXECUTION_SLICE_MS = 12;
  const EXECUTION_SLICE_STEPS = 40;
  const SERIAL_FLUSH_DELAY_MS = 100;
  const MAX_SERIAL_LINES = 400;
  const SERIAL_WRITE_TIMEOUT_MS = 1800;
  const BLUETOOTH_VALUE_CACHE_MS = 750;
  const MAX_SPEECH_COMMAND_QUEUE = 2;

  let workspace;
  let measurements;
  let sketch;
  let rawSerial = false;
  let serialOpening = false;
  let serialPort;
  let serialReader;
  let serialWriter;
  let serialConnected = false;
  let serialDisconnecting = false;
  let serialSession = 0;
  let serialWriteQueue = Promise.resolve();
  let runtimeReady = false;
  let runtimeVersion = "";
  let serialTransport = "unknown";
  let serialBuffer = "";
  let lastBluetoothValue = "";
  let lastBluetoothValueAt = 0;
  let selectedBlockId = null;
  let copiedBlockState = null;
  let toastTimer;
  let codeRefreshTimer = null;
  let codeDirty = true;
  let serialDirty = false;
  let activeSideTab = "board";
  let autosaveIdleHandle = null;
  let deferredInstallPrompt = null;
  let requestSequence = 1;
  let runCancelled = false;
  let running = false;
  let executionSliceStarted = 0;
  let executionSliceSteps = 0;
  let serialFlushTimer = null;
  let speechRecognition = null;
  let speechListening = false;
  let speechShouldRestart = false;
  let speechPausedForTts = false;
  let speechRestartTimer = null;
  let speechInterimTimer = null;
  let lastHandledSpeechKey = "";
  let lastHandledSpeechAt = 0;
  let lastSpeechText = "";
  let lastSpeechNumber = 0;
  let speechExecutionQueue = Promise.resolve();
  let speechPendingCommands = 0;
  let speechCommandExecuting = false;
  let aiSessionReady = false;
  let speechCommandActiveUntil = 0;
  let speechCommandTimer = null;
  let speechActiveWakeBlock = null;
  const valueWaiters = new Map();
  const lineWaiters = [];
  const runtimeReadyWaiters = [];
  const liveVariables = new Map();
  const serialLogLines = [];
  const digitalOptions = DIGITAL_PINS.map(pin => [`D${pin}`, String(pin)]);
  const pwmOptions = PWM_PINS.map(pin => [`D${pin} (PWM)`, String(pin)]);
  const analogOptions = ANALOG_PINS.map((pin, index) => [pin, String(index)]);
  const digitalFields = () => isMega() ? Array.from({ length: 52 }, (_, i) => [`D${i + 2}`, String(i + 2)]) : digitalOptions;
  const analogFields = () => isMega() ? Array.from({ length: 16 }, (_, i) => [`A${i}`, String(i)]) : analogOptions;
  const pwmFields = () => isMega() ? [...Array.from({ length: 12 }, (_, i) => i + 2), 44, 45, 46].map(pin => [`D${pin} (PWM)`, String(pin)]) : pwmOptions;

  const PIANO_NOTES = [554,622,740,831,932,523,587,659,698,784,880,988,1047,1175,1319,1397];
  const TTP229_CPP = `uint8_t readTtp229(uint8_t scl, uint8_t sdo) {
  // One module, 16-key active-LOW two-wire mode. Do not touch during calibration.
  static uint8_t oldScl = 255, oldSdo = 255, raw = 0, stable = 0;
  static unsigned long scanned = 0, changed = 0;
  if (scl == sdo || scl < 2 || scl > 13 || sdo < 2 || sdo > 13) return 0;
  if (scl != oldScl || sdo != oldSdo) {
    oldScl = scl; oldSdo = sdo; raw = stable = 0;
    digitalWrite(scl, HIGH); pinMode(scl, OUTPUT); pinMode(sdo, INPUT_PULLUP);
    delay(600);
    scanned = millis() - 10; changed = millis();
  }
  unsigned long now = millis();
  if (now - scanned < 10) return stable;
  scanned = now;
  uint8_t key = 0;
  for (uint8_t i = 0; i < 16; ++i) {
    digitalWrite(scl, LOW); delayMicroseconds(20);
    if (digitalRead(sdo) == LOW && !key) key = i + 1;
    digitalWrite(scl, HIGH); delayMicroseconds(20);
  }
  if (key != raw) { raw = key; changed = now; }
  if (now - changed >= 25) stable = raw;
  return stable;
}
uint16_t pianoFrequency(int key, uint8_t high) {
  static const uint16_t notes[16] = {554,622,740,831,932,523,587,659,698,784,880,988,1047,1175,1319,1397};
  return key >= 1 && key <= 16 ? notes[key - 1] * (high ? 4 : 1) : 0;
}`;

  const dhtTypeOptions = [["DHT11", "11"], ["DHT22", "22"]];

  const blocks = [
    {
      type: "operator_integer", message0: "%1 정수로 변환",
      args0: [{ type: "input_value", name: "VALUE", check: "Number" }],
      output: "Number", inputsInline: true, colour: 120,
      tooltip: "소수점 아래를 버립니다. 예: 23.8 → 23, -3.8 → -3"
    },
    {
      type: "operator_random", message0: "%1 부터 %2 사이의 난수",
      args0: [{ type: "input_value", name: "FROM", check: "Number" }, { type: "input_value", name: "TO", check: "Number" }],
      output: "Number", inputsInline: true, colour: 120,
      tooltip: "양 끝을 포함하는 임의의 정수입니다. 소수는 버리고, 두 수의 순서가 바뀌어도 동작합니다."
    },
    {
      type: "operator_join", message0: "%1 와(과) %2 결합하기",
      args0: [{ type: "input_value", name: "A" }, { type: "input_value", name: "B" }],
      output: "String", inputsInline: true, colour: 120,
      tooltip: "글자나 숫자를 이어 붙입니다. 예: 온도: 와 23 → 온도:23"
    },
    {
      type: "operator_map", message0: "%1 값을 %2 ~ %3 범위에서 %4 ~ %5 범위로 변환한 값",
      args0: ["VALUE", "IN_MIN", "IN_MAX", "OUT_MIN", "OUT_MAX"].map(name => ({ type: "input_value", name, check: "Number" })),
      output: "Number", inputsInline: true, colour: 120,
      tooltip: "비율에 맞춰 범위를 변환합니다. 소수도 유지하며 범위 밖 값도 계산합니다. 원래 범위의 양 끝이 같으면 새 범위의 시작값을 반환합니다."
    },
    {
      type: "arduino_start",
      message0: "🚩 시작하면",
      nextStatement: null,
      colour: 48,
      tooltip: "보드 또는 USB 실시간 실행이 시작될 때 한 번 실행합니다."
    },
    {
      type: "arduino_loop",
      message0: "🔁 계속 실행",
      nextStatement: null,
      colour: 48,
      tooltip: "정지할 때까지 아래 블록을 반복합니다."
    },
    {
      type: "control_stop",
      message0: "실행 멈추기",
      previousStatement: null,
      colour: 25,
      tooltip: "여기서 전체 코딩을 멈추고 다음 반복도 실행하지 않습니다. 출력은 마지막 상태를 유지합니다. 모터를 멈추려면 앞에 모터 정지를 넣으세요. 다시 실행하거나 보드를 재시작하면 처음부터 실행합니다."
    },
    {
      type: "control_wait",
      message0: "%1 초 기다리기",
      args0: [{ type: "input_value", name: "SECONDS", check: "Number" }],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 25
    },
    {
      type: "control_forever",
      message0: "계속 반복하기",
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      previousStatement: null,
      nextStatement: null,
      colour: 25
    },
    {
      type: "sensor_analog",
      message0: "%1 센서 %2 값",
      args0: [
        {
          type: "field_dropdown",
          name: "SENSOR",
          options: [["조도", "light"], ["토양수분", "soil"], ["가변저항", "pot"], ["아날로그", "analog"]]
        },
        { type: "field_dropdown", name: "PIN", options: analogFields }
      ],
      output: "Number",
      colour: 155
    },
    {
      type: "sensor_light",
      message0: "조도센서 %1 핀 값",
      args0: [{ type: "field_dropdown", name: "PIN", options: analogFields }],
      output: "Number",
      colour: 250
    },
    {
      type: "sensor_soil",
      message0: "토양수분센서 %1 핀 값",
      args0: [{ type: "field_dropdown", name: "PIN", options: analogFields }],
      output: "Number",
      colour: 250
    },
    {
      type: "sensor_push_button",
      message0: "푸시 버튼 스위치 %1 핀 눌림 상태",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      output: "Boolean",
      colour: 250
    },
    {
      type: "sensor_tact_button",
      message0: "택트 스위치 %1 핀 눌림 상태",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      output: "Boolean",
      colour: 250
    },
    {
      type: "pin_digital_read",
      message0: "디지털 입력 핀 %1 값",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      output: "Number",
      colour: 65,
      tooltip: "선택한 디지털 핀을 INPUT으로 설정하고 0(LOW) 또는 1(HIGH)을 읽습니다."
    },
    {
      type: "pin_analog_read",
      message0: "아날로그 입력 핀 %1 값",
      args0: [{ type: "field_dropdown", name: "PIN", options: analogFields }],
      output: "Number",
      colour: 65,
      tooltip: "선택한 아날로그 핀에서 0~1023 값을 읽습니다."
    },
    {
      type: "pin_digital_write",
      message0: "디지털 출력 핀 %1 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "STATE", options: [["HIGH", "1"], ["LOW", "0"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 65,
      tooltip: "선택한 디지털 핀을 OUTPUT으로 설정하고 HIGH 또는 LOW를 출력합니다."
    },
    {
      type: "pin_pwm_write",
      message0: "PWM 출력 핀 %1 값 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: pwmFields },
        { type: "input_value", name: "VALUE", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 65,
      tooltip: "UNO·Nano PWM 핀에 0~255 값을 출력합니다. 두 보드에는 별도의 DAC 아날로그 출력이 없습니다."
    },
    {
      type: "sensor_button",
      message0: "터치센서 %1 감지?",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      output: "Boolean",
      colour: 155,
      tooltip: "터치센서의 디지털 출력이 HIGH(1)이면 참이 됩니다."
    },
    {
      type: "sensor_ultrasonic",
      message0: "초음파센서 (trig %1, echo %2) 거리 (cm)",
      args0: [
        { type: "field_dropdown", name: "TRIG", options: digitalFields },
        { type: "field_dropdown", name: "ECHO", options: digitalFields }
      ],
      output: "Number",
      inputsInline: true,
      colour: 155
    },
    {
      type: "sensor_dht",
      message0: "%1 핀 %2의 %3",
      args0: [
        { type: "field_dropdown", name: "TYPE", options: dhtTypeOptions },
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "FIELD", options: [["온도(℃)", "temperature"], ["습도(%)", "humidity"]] }
      ],
      output: "Number",
      colour: 155
    },
    {
      type: "sensor_dht_simple",
      message0: "온습도센서 %1 핀 %2 %3 값",
      args0: [
        { type: "field_dropdown", name: "TYPE", options: dhtTypeOptions },
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "FIELD", options: [["온도", "temperature"], ["습도", "humidity"]] }
      ],
      output: "Number",
      colour: 250,
      tooltip: "선택한 DHT11 또는 DHT22 센서의 온도나 습도를 읽습니다."
    },
    {
      type: "sensor_dust",
      message0: "미세먼지센서 (LED %1, OUT %2) 값 (μg/m³)",
      args0: [
        { type: "field_dropdown", name: "LED_PIN", options: digitalFields },
        { type: "field_dropdown", name: "ANALOG_PIN", options: analogFields }
      ],
      output: "Number",
      inputsInline: true,
      colour: 155,
      tooltip: "Sharp GP2Y1010 계열 센서의 원시 아날로그 값을 읽습니다."
    },
    {
      type: "husky_algorithm",
      message0: "HuskyLens 모드 %1",
      args0: [{
        type: "field_dropdown",
        name: "ALGORITHM",
        options: [
          ["물체 추적", "1"],
          ["물체 인식", "2"],
          ["색상 인식", "4"],
          ["선 추적", "3"],
          ["얼굴 인식", "0"],
          ["태그 인식", "5"],
          ["물체 분류", "6"]
        ]
      }],
      previousStatement: null,
      nextStatement: null,
      colour: 165,
      tooltip: "HuskyLens를 I²C 모드로 설정하고 UNO·Nano의 SDA A4, SCL A5에 연결합니다."
    },
    {
      type: "husky_seen",
      message0: "HuskyLens ID %1 보임?",
      args0: [{ type: "input_value", name: "ID", check: "Number" }],
      output: "Boolean",
      colour: 165
    },
    {
      type: "husky_value",
      message0: "HuskyLens ID %1의 %2",
      args0: [
        { type: "input_value", name: "ID", check: "Number" },
        { type: "field_dropdown", name: "FIELD", options: [
          ["X 중심", "x"], ["Y 중심", "y"], ["너비", "width"], ["높이", "height"]
        ] }
      ],
      output: "Number",
      inputsInline: true,
      colour: 165
    },
    {
      type: "speech_wake_word",
      message0: "🎤 호출어 %1 → %2초 대기",
      args0: [
        { type: "field_input", name: "WAKE", text: "친구야" },
        { type: "field_number", name: "TIMEOUT", value: 8, min: 3, max: 30, precision: 1 }
      ],
      nextStatement: null,
      inputsInline: true,
      colour: 315,
      tooltip: "호출어를 말하거나 AI 채팅에 입력한 뒤 명령 블록이 동작합니다."
    },
    {
      type: "speech_when_heard",
      message0: "🗣️ 호출 후 음성에서 %1 이(가) 들리면",
      args0: [{ type: "field_input", name: "COMMAND", text: "선풍기 1단 켜" }],
      nextStatement: null,
      colour: 315,
      tooltip: "호출어가 감지된 뒤 지정한 한국어 명령이 들리면 아래 블록을 실행합니다."
    },
    {
      type: "speech_result",
      message0: "음성 인식 결과",
      output: "String",
      colour: 315,
      tooltip: "마지막으로 인식된 전체 문장을 가져옵니다."
    },
    {
      type: "speech_number",
      message0: "음성에서 숫자 가져오기",
      output: "Number",
      colour: 315,
      tooltip: "‘속도 150’, ‘2단’처럼 마지막 음성에 포함된 숫자를 가져옵니다."
    },
    {
      type: "speech_speak",
      message0: "음성으로 %1 말하기",
      args0: [{ type: "input_value", name: "VALUE" }],
      previousStatement: null,
      nextStatement: null,
      colour: 315,
      tooltip: "브라우저의 한국어 음성합성으로 안내 문장을 말합니다."
    },
    {
      type: "speech_stop",
      message0: "음성 인식 중지",
      previousStatement: null,
      nextStatement: null,
      colour: 315
    },
    {
      type: "led_digital",
      message0: "LED 핀 %1 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "STATE", options: [["켜기", "1"], ["끄기", "0"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 110
    },
    {
      type: "led_pwm",
      message0: "LED 밝기 핀 %1 값 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: pwmFields },
        { type: "input_value", name: "VALUE", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 110
    },
    {
      type: "motor_set",
      message0: "DC모터 IN1 %1 IN2 %2 속도 %3",
      args0: [
        { type: "field_dropdown", name: "IN1", options: pwmFields },
        { type: "field_dropdown", name: "IN2", options: pwmFields },
        { type: "input_value", name: "SPEED", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 205,
      tooltip: "-255~255, 0은 정지입니다."
    },
    {
      type: "motor_stop",
      message0: "DC모터 IN1 %1 IN2 %2 정지",
      args0: [
        { type: "field_dropdown", name: "IN1", options: pwmFields },
        { type: "field_dropdown", name: "IN2", options: pwmFields }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 205
    },
    {
      type: "servo_write",
      message0: "서보모터 %1 번 핀 %2 각도로 회전",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "ANGLE", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 285
    },
    {
      type: "servo_write_for",
      message0: "서보모터 %1 번 핀 %2 ~ %3 각도로 %4 초 동안 1도씩 회전",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "FROM", check: "Number" },
        { type: "input_value", name: "TO", check: "Number" },
        { type: "input_value", name: "SECONDS", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 285
    },
    {
      type: "servo_detach",
      message0: "서보모터 %1 번 핀 연결 해제",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      previousStatement: null,
      nextStatement: null,
      colour: 285
    },
    {
      type: "dc_motor_digital",
      message0: "DC 모터 %1 핀 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "STATE", options: [["켜기", "1"], ["끄기", "0"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 285
    },
    {
      type: "dc_motor_pwm",
      message0: "DC 모터 %1 핀 세기 %2 출력 (0~255)",
      args0: [
        { type: "field_dropdown", name: "PIN", options: pwmFields },
        { type: "input_value", name: "VALUE", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 285
    },
    {
      type: "stepper_28byj_rotate",
      message0: "28BYJ-48 D8~D11 %1 속도 %2 RPM 각도 %3° 회전",
      args0: [
        { type: "field_dropdown", name: "DIRECTION", options: [["시계방향", "1"], ["반시계방향", "-1"]] },
        { type: "field_number", name: "RPM", value: 10, min: 1, max: 15, precision: 1 },
        { type: "input_value", name: "ANGLE", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 285,
      tooltip: "ULN2003 IN1→D8, IN2→D9, IN3→D10, IN4→D11로 연결합니다. 1~15RPM과 각도를 지정할 수 있습니다. 일반적인 5V 모터는 ULN2003의 +에 5V를 연결하고 GND를 Arduino와 공통으로 연결하세요."
    },
    {
      type: "stepper_28byj_release",
      message0: "28BYJ-48 D8~D11 코일 전원 끄기",
      previousStatement: null,
      nextStatement: null,
      colour: 285,
      tooltip: "회전 후 코일 전원을 꺼 발열을 줄입니다. 위치 고정 힘도 함께 해제됩니다."
    },
    {
      type: "ttp229_key",
      message0: "TTP229 SCL %1 SDO %2 누른 키 번호",
      args0: [
        { type: "field_dropdown", name: "SCL", options: digitalFields },
        { type: "field_dropdown", name: "SDO", options: digitalFields }
      ],
      output: "Number", inputsInline: true, colour: 35,
      tooltip: "TTP229 1개를 16키·active-LOW·2선 모드로 설정하세요. 처음 0.6초는 손을 떼세요. 안 누르면 0, 여러 키는 가장 작은 번호를 반환합니다. SCL/SDO는 서로 다른 핀을 사용하세요."
    },
    {
      type: "piano_frequency",
      message0: "터치 피아노 키 %1 의 주파수 %2",
      args0: [
        { type: "input_value", name: "KEY", check: "Number" },
        { type: "field_dropdown", name: "HIGH", options: [["높은 음역 C7", "1"], ["기존 코드 음역 C5", "0"]] }
      ],
      output: "Number", inputsInline: true, colour: 35,
      tooltip: "1~5: 도♯·레♯·파♯·솔♯·라♯, 6~12: 도·레·미·파·솔·라·시, 13~16: 높은 도·레·미·파. 키 0은 무음입니다."
    },
    {
      type: "buzzer_hold",
      message0: "피에조 핀 %1 주파수 %2 Hz 계속 연주 (0은 끄기)",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "FREQ", check: "Number" }
      ],
      previousStatement: null, nextStatement: null, inputsInline: true, colour: 35,
      tooltip: "기다리지 않고 다음 블록을 실행합니다. 터치 피아노 주파수를 연결하면 손을 뗄 때 자동으로 소리가 꺼집니다. 수동형 피에조를 사용하세요."
    },
    {
      type: "buzzer_note",
      message0: "피에조 핀 %1 음 %2 %3초 연주",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "field_dropdown", name: "NOTE", options: [
          ["도 (2093 Hz)", "2093"], ["레 (2349 Hz)", "2349"],
          ["미 (2637 Hz)", "2637"], ["파 (2794 Hz)", "2794"],
          ["솔 (3136 Hz)", "3136"], ["라 (3520 Hz)", "3520"],
          ["시 (3951 Hz)", "3951"], ["높은 도 (4186 Hz)", "4186"]
        ] },
        { type: "field_number", name: "SECONDS", value: 0.5, min: 0.01, max: 60, precision: 0.01 }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 35,
      tooltip: "수동형 피에조용 도레미파솔라시도(C7~C8)입니다. 지정한 시간 동안 연주한 뒤 다음 블록을 실행합니다. 실제 소리 크기는 부품의 공진 특성에 따라 달라집니다."
    },
    {
      type: "buzzer_tone",
      message0: "피에조 핀 %1 주파수 %2 Hz %3초",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "FREQ", check: "Number" },
        { type: "input_value", name: "SECONDS", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 35
    },
    {
      type: "buzzer_stop",
      message0: "피에조 핀 %1 소리 끄기",
      args0: [{ type: "field_dropdown", name: "PIN", options: digitalFields }],
      previousStatement: null,
      nextStatement: null,
      colour: 35
    },
    {
      type: "lcd_begin",
      message0: "I²C LCD 시작 주소 %1 크기 %2",
      args0: [
        { type: "field_dropdown", name: "ADDRESS", options: [["0x27", "39"], ["0x3F", "63"]] },
        { type: "field_dropdown", name: "SIZE", options: [["16×2", "16x2"], ["20×4", "20x4"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 185
    },
    {
      type: "lcd_print",
      message0: "LCD 행 %1 열 %2에 %3 출력",
      args0: [
        { type: "input_value", name: "ROW", check: "Number" },
        { type: "input_value", name: "COL", check: "Number" },
        { type: "input_value", name: "VALUE" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 185
    },
    {
      type: "lcd_clear",
      message0: "LCD 화면 지우기",
      previousStatement: null,
      nextStatement: null,
      colour: 185
    },
    {
      type: "oled_begin",
      message0: "0.96 OLED 시작 주소 %1 글자 크기 %2",
      args0: [
        { type: "field_dropdown", name: "ADDRESS", options: [["0x3C", "60"], ["0x3D", "61"]] },
        { type: "field_dropdown", name: "SIZE", options: [["1배", "1"], ["2배", "2"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 195,
      tooltip: "SSD1306 128×64 I²C OLED를 시작합니다. 2배 크기는 행 0~3에서 사용합니다. UNO·Nano는 SDA A4, SCL A5에 연결합니다."
    },
    {
      type: "oled_print",
      message0: "OLED 행 %1 열 %2에 %3 출력",
      args0: [
        { type: "input_value", name: "ROW", check: "Number" },
        { type: "input_value", name: "COL", check: "Number" },
        { type: "input_value", name: "VALUE" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 195,
      tooltip: "행 0~7, 열 0~15에 값을 표시합니다. 보드 저장 모드는 숫자와 . - : % 기호에 최적화되어 있습니다."
    },
    {
      type: "oled_clear",
      message0: "OLED 화면 지우기",
      previousStatement: null,
      nextStatement: null,
      colour: 195
    },

    {
      type: "neo_strip_begin",
      message0: "Mega 네오픽셀 채널 %1 시작 핀 %2 개수 %3",
      args0: [
        { type: "field_dropdown", name: "CHANNEL", options: neoChannels },
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "COUNT", check: "Number" }
      ], previousStatement: null, nextStatement: null, inputsInline: true, colour: 290
    },
    {
      type: "neo_strip_set",
      message0: "Mega 네오픽셀 채널 %1 번호 %2 R %3 G %4 B %5",
      args0: [
        { type: "field_dropdown", name: "CHANNEL", options: neoChannels },
        ...["INDEX", "R", "G", "B"].map(name => ({ type: "input_value", name, check: "Number" }))
      ], previousStatement: null, nextStatement: null, inputsInline: true, colour: 290
    },
    {
      type: "neo_strip_clear",
      message0: "Mega 네오픽셀 채널 %1 끄기",
      args0: [{ type: "field_dropdown", name: "CHANNEL", options: neoChannels }],
      previousStatement: null, nextStatement: null, colour: 290
    },
    {
      type: "neo_begin",
      message0: "네오픽셀 시작 핀 %1 LED 개수 %2",
      args0: [
        { type: "field_dropdown", name: "PIN", options: digitalFields },
        { type: "input_value", name: "COUNT", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 290
    },
    {
      type: "neo_set",
      message0: "네오픽셀 번호 %1 R %2 G %3 B %4",
      args0: [
        { type: "input_value", name: "INDEX", check: "Number" },
        { type: "input_value", name: "R", check: "Number" },
        { type: "input_value", name: "G", check: "Number" },
        { type: "input_value", name: "B", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 290
    },
    {
      type: "neo_fill",
      message0: "네오픽셀 모든 LED 색 %1 밝기 %2",
      args0: [
        { type: "field_dropdown", name: "COLOR", options: [
          ["🔴 빨강", "255,0,0"], ["🟠 주황", "255,80,0"],
          ["🟡 노랑", "255,255,0"], ["🟢 초록", "0,255,0"],
          ["🔵 하늘", "0,255,255"], ["🔷 파랑", "0,0,255"],
          ["🟣 보라", "128,0,255"], ["⚪ 흰색", "255,255,255"]
        ] },
        { type: "input_value", name: "BRIGHTNESS", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 290,
      tooltip: "연결된 모든 네오픽셀을 대표색으로 켭니다. 밝기는 0(꺼짐)~255(최대)입니다."
    },
    {
      type: "neo_clear",
      message0: "네오픽셀 모두 끄기",
      previousStatement: null,
      nextStatement: null,
      colour: 290
    },
    {
      type: "mp3_begin",
      message0: "DFPlayer 시작 모듈 TX → RX %1 모듈 RX ← TX %2 볼륨 %3",
      args0: [
        { type: "field_dropdown", name: "RX", options: digitalFields },
        { type: "field_dropdown", name: "TX", options: digitalFields },
        { type: "input_value", name: "VOLUME", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 330,
      tooltip: "DFPlayer TX를 선택한 Arduino RX 핀에, DFPlayer RX를 선택한 Arduino TX 핀에 연결합니다."
    },
    {
      type: "mp3_play",
      message0: "DFPlayer %1번 음악 재생",
      args0: [{ type: "input_value", name: "TRACK", check: "Number" }],
      previousStatement: null,
      nextStatement: null,
      colour: 330
    },
    {
      type: "mp3_play_for",
      message0: "DFPlayer %1번 파일 %2초 동안 재생",
      args0: [
        { type: "input_value", name: "TRACK", check: "Number" },
        { type: "input_value", name: "SECONDS", check: "Number" }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 330
    },
    {
      type: "mp3_volume",
      message0: "DFPlayer 볼륨 %1",
      args0: [{ type: "input_value", name: "VOLUME", check: "Number" }],
      previousStatement: null,
      nextStatement: null,
      colour: 330
    },
    {
      type: "mp3_stop",
      message0: "DFPlayer 정지",
      previousStatement: null,
      nextStatement: null,
      colour: 330
    },
    {
      type: "bt_begin",
      message0: "Bluetooth 시작 Arduino RX %1 TX %2 속도 %3",
      args0: [
        { type: "field_dropdown", name: "RX", options: digitalFields },
        { type: "field_dropdown", name: "TX", options: digitalFields },
        { type: "field_dropdown", name: "BAUD", options: [["9600", "9600"], ["38400", "38400"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      colour: 14,
      tooltip: "USB 통신(D0·D1)과 Bluetooth(D2·D3)는 동시에 사용할 수 있습니다. 포트 선택창에서는 Arduino 또는 USB-SERIAL(CH340) 포트를 선택하세요."
    },
    {
      type: "bt_send",
      message0: "Bluetooth로 %1 보내기",
      args0: [{ type: "input_value", name: "VALUE" }],
      previousStatement: null,
      nextStatement: null,
      colour: 14
    },
    {
      type: "bt_available",
      message0: "Bluetooth 수신이 들어왔는가?",
      output: "Boolean",
      colour: 14
    },
    {
      type: "bt_read",
      message0: "Bluetooth 수신값 읽기",
      output: "String",
      colour: 14
    },
    {
      type: "bt_received_item",
      message0: "Bluetooth 수신된 %1개의 값 중 %2번째 값",
      args0: [
        { type: "input_value", name: "COUNT", check: "Number" },
        { type: "input_value", name: "INDEX", check: "Number" }
      ],
      output: "String",
      inputsInline: true,
      colour: 14
    },
    {
      type: "bt_value_equals",
      message0: "Bluetooth 수신값 = %1",
      args0: [{ type: "input_value", name: "VALUE" }],
      output: "Boolean",
      inputsInline: true,
      colour: 14
    },
    {
      type: "bt_send_many",
      message0: "Bluetooth로 %1 전송하기 (이어 보내기)",
      args0: [{ type: "input_value", name: "VALUE" }],
      previousStatement: null,
      nextStatement: null,
      colour: 14,
      tooltip: "줄바꿈 없이 전송하므로 여러 블록을 이어서 보낼 수 있습니다."
    },
    {
      type: "bt_set_name",
      message0: "Bluetooth 이름 변경 %1 방식 %2",
      args0: [
        { type: "input_value", name: "NAME" },
        { type: "field_dropdown", name: "MODE", options: [["HC-06 기본", "0"], ["HC-05 AT모드", "1"]] }
      ],
      previousStatement: null,
      nextStatement: null,
      inputsInline: true,
      colour: 14,
      tooltip: "연결되지 않은 명령 모드에서 사용합니다. HC-05 AT모드는 KEY/EN 설정과 38400bps가 필요합니다."
    },
    {
      type: "serial_print",
      message0: "시리얼에 %1 출력",
      args0: [{ type: "input_value", name: "VALUE" }],
      previousStatement: null,
      nextStatement: null,
      colour: 300
    },
    {
      type: "my_function_def",
      message0: "🧩 내 블록 %1 정의",
      args0: [{ type: "field_input", name: "NAME", text: "새 동작" }],
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      colour: 300
    },
    {
      type: "my_function_def_value",
      message0: "🧩 값 내 블록 %1 정의",
      args0: [{ type: "field_input", name: "NAME", text: "새 값" }],
      message1: "실행 %1",
      args1: [{ type: "input_statement", name: "DO" }],
      message2: "결과 %1",
      args2: [{ type: "input_value", name: "RETURN" }],
      colour: 300
    }
  ];

  Blockly.defineBlocksWithJsonArray(blocks);

  function functionOptions(valueFunction) {
    if (!workspace) return [["먼저 정의하세요", "__none__"]];
    const type = valueFunction ? "my_function_def_value" : "my_function_def";
    const names = workspace.getAllBlocks(false)
      .filter(block => block.type === type)
      .map(block => String(block.getFieldValue("NAME") || "").trim())
      .filter(Boolean);
    return names.length ? [...new Set(names)].map(name => [name, name]) : [["먼저 정의하세요", "__none__"]];
  }

  Blockly.Blocks.my_function_call = {
    init() {
      this.appendDummyInput().appendField("내 블록")
        .appendField(new Blockly.FieldDropdown(() => functionOptions(false)), "NAME")
        .appendField("실행");
      this.setPreviousStatement(true);
      this.setNextStatement(true);
      this.setColour(300);
    }
  };

  Blockly.Blocks.my_function_call_value = {
    init() {
      this.appendDummyInput().appendField("값 내 블록")
        .appendField(new Blockly.FieldDropdown(() => functionOptions(true)), "NAME");
      this.setOutput(true);
      this.setColour(300);
    }
  };

  const numberShadow = value => ({ shadow: { type: "math_number", fields: { NUM: value } } });
  const textShadow = value => ({ shadow: { type: "text", fields: { TEXT: value } } });
  const toolbox = {
    kind: "categoryToolbox",
    contents: [
      { kind: "category", name: "시작", colour: "48", contents: [
        { kind: "block", type: "arduino_start" },
        { kind: "block", type: "arduino_loop" }
      ] },
      { kind: "category", name: "핀 입·출력", colour: "65", contents: [
        { kind: "block", type: "pin_digital_read" },
        { kind: "block", type: "pin_analog_read" },
        { kind: "block", type: "pin_digital_write" },
        { kind: "block", type: "pin_pwm_write", inputs: { VALUE: numberShadow(128) } }
      ] },
      { kind: "category", name: "입력", colour: "250", contents: [
        { kind: "block", type: "sensor_light", fields: { PIN: "0" } },
        { kind: "block", type: "sensor_ultrasonic", fields: { TRIG: "13", ECHO: "12" } },
        { kind: "block", type: "sensor_dht_simple", fields: { TYPE: "11", PIN: "4", FIELD: "temperature" } },
        { kind: "block", type: "sensor_dust", fields: { LED_PIN: "2", ANALOG_PIN: "0" } },
        { kind: "block", type: "sensor_soil", fields: { PIN: "1" } },
        { kind: "block", type: "sensor_push_button", fields: { PIN: "2" } },
        { kind: "block", type: "sensor_tact_button", fields: { PIN: "2" } }
      ] },
      { kind: "category", name: "HuskyLens", colour: "165", contents: [
        { kind: "block", type: "husky_algorithm" },
        { kind: "block", type: "husky_seen", inputs: { ID: numberShadow(1) } },
        { kind: "block", type: "husky_value", inputs: { ID: numberShadow(1) } }
      ] },
      { kind: "category", name: "인공지능", colour: "315", contents: [
        { kind: "block", type: "speech_wake_word", fields: { WAKE: "친구야", TIMEOUT: 8 } },
        { kind: "block", type: "speech_when_heard", fields: { COMMAND: "선풍기 1단 켜" } },
        { kind: "block", type: "speech_result" },
        { kind: "block", type: "speech_number" },
        { kind: "block", type: "speech_speak", inputs: { VALUE: textShadow("선풍기를 켭니다") } },
        { kind: "block", type: "speech_stop" }
      ] },
      { kind: "category", name: "LED", colour: "110", contents: [
        { kind: "block", type: "led_digital" },
        { kind: "block", type: "led_pwm", inputs: { VALUE: numberShadow(128) } }
      ] },
      { kind: "category", name: "모터", colour: "285", contents: [
        { kind: "block", type: "servo_write", fields: { PIN: "8" }, inputs: { ANGLE: numberShadow(0) } },
        { kind: "block", type: "servo_write_for", fields: { PIN: "8" }, inputs: { FROM: numberShadow(0), TO: numberShadow(180), SECONDS: numberShadow(1) } },
        { kind: "block", type: "servo_detach", fields: { PIN: "8" } },
        { kind: "block", type: "dc_motor_digital", fields: { PIN: "5", STATE: "1" } },
        { kind: "block", type: "dc_motor_pwm", fields: { PIN: "5" }, inputs: { VALUE: numberShadow(255) } },
        { kind: "block", type: "stepper_28byj_rotate", fields: { DIRECTION: "1", RPM: 10 }, inputs: { ANGLE: numberShadow(360) } },
        { kind: "block", type: "stepper_28byj_release" }
      ] },
      { kind: "category", name: "피에조", colour: "35", contents: [
        { kind: "block", type: "ttp229_key", fields: { SCL: "2", SDO: "3" } },
        { kind: "block", type: "piano_frequency", inputs: { KEY: numberShadow(6) } },
        { kind: "block", type: "buzzer_hold", fields: { PIN: "12" }, inputs: { FREQ: { block: { type: "piano_frequency", fields: { HIGH: "1" }, inputs: { KEY: { block: { type: "ttp229_key", fields: { SCL: "2", SDO: "3" } } } } } } } },
        { kind: "block", type: "buzzer_note", fields: { PIN: "8" } },
        { kind: "block", type: "buzzer_tone", inputs: { FREQ: numberShadow(262), SECONDS: numberShadow(0.5) } },
        { kind: "block", type: "buzzer_stop" }
      ] },
      { kind: "category", name: "I²C LCD", colour: "185", contents: [
        { kind: "block", type: "lcd_begin" },
        { kind: "block", type: "lcd_print", inputs: { ROW: numberShadow(0), COL: numberShadow(0), VALUE: textShadow("안녕하세요") } },
        { kind: "block", type: "lcd_clear" }
      ] },
      { kind: "category", name: "0.96 OLED", colour: "195", contents: [
        { kind: "block", type: "oled_begin" },
        { kind: "block", type: "oled_print", inputs: { ROW: numberShadow(0), COL: numberShadow(0), VALUE: numberShadow(123) } },
        { kind: "block", type: "oled_clear" }
      ] },
      { kind: "category", name: "네오픽셀", colour: "290", contents: [
        { kind: "block", type: "neo_begin", inputs: { COUNT: numberShadow(8) } },
        { kind: "block", type: "neo_fill", fields: { COLOR: "255,0,0" }, inputs: { BRIGHTNESS: numberShadow(128) } },
        { kind: "block", type: "neo_set", inputs: { INDEX: numberShadow(0), R: numberShadow(255), G: numberShadow(0), B: numberShadow(0) } },
        { kind: "block", type: "neo_clear" },
        { kind: "block", type: "neo_strip_begin", inputs: { COUNT: numberShadow(8) } },
        { kind: "block", type: "neo_strip_set", inputs: { INDEX: numberShadow(0), R: numberShadow(40), G: numberShadow(0), B: numberShadow(0) } },
        { kind: "block", type: "neo_strip_clear" }
      ] },
      { kind: "category", name: "MP3", colour: "330", contents: [
        { kind: "block", type: "mp3_begin", fields: { RX: "10", TX: "11" }, inputs: { VOLUME: numberShadow(20) } },
        { kind: "block", type: "mp3_play", inputs: { TRACK: numberShadow(1) } },
        { kind: "block", type: "mp3_play_for", inputs: { TRACK: numberShadow(1), SECONDS: numberShadow(5) } },
        { kind: "block", type: "mp3_volume", inputs: { VOLUME: numberShadow(20) } },
        { kind: "block", type: "mp3_stop" }
      ] },
      { kind: "category", name: "Bluetooth", colour: "14", contents: [
        { kind: "block", type: "bt_begin", fields: { RX: "2", TX: "3", BAUD: "9600" } },
        { kind: "block", type: "bt_available" },
        { kind: "block", type: "bt_read" },
        { kind: "block", type: "bt_received_item", inputs: { COUNT: numberShadow(1), INDEX: numberShadow(1) } },
        { kind: "block", type: "bt_value_equals", inputs: { VALUE: textShadow("1") } },
        { kind: "block", type: "bt_send", inputs: { VALUE: textShadow("전진") } },
        { kind: "block", type: "bt_send_many", inputs: { VALUE: textShadow("값") } },
        { kind: "block", type: "bt_set_name", inputs: { NAME: textShadow("OneMaker") } }
      ] },
      { kind: "category", name: "제어", colour: "25", contents: [
        { kind: "block", type: "control_wait", inputs: { SECONDS: numberShadow(1) } },
        { kind: "block", type: "controls_repeat_ext", inputs: { TIMES: numberShadow(10) } },
        { kind: "block", type: "control_forever" },
        { kind: "block", type: "control_stop" },
        { kind: "block", type: "controls_if" }
      ] },
      { kind: "category", name: "연산", colour: "230", contents: [
        { kind: "block", type: "math_number", fields: { NUM: 0 } },
        { kind: "block", type: "math_arithmetic" },
        { kind: "block", type: "operator_integer", inputs: { VALUE: numberShadow(23.8) } },
        { kind: "block", type: "operator_random", inputs: { FROM: numberShadow(1), TO: numberShadow(10) } },
        { kind: "block", type: "operator_join", inputs: { A: textShadow("가위"), B: textShadow("나무") } },
        { kind: "block", type: "operator_map", inputs: { VALUE: numberShadow(0), IN_MIN: numberShadow(0), IN_MAX: numberShadow(1023), OUT_MIN: numberShadow(0), OUT_MAX: numberShadow(100) } },
        { kind: "block", type: "logic_compare" },
        { kind: "block", type: "logic_operation" },
        { kind: "block", type: "logic_negate" },
        { kind: "block", type: "logic_boolean" },
        { kind: "block", type: "text" },
        { kind: "block", type: "text_join" }
      ] },
      { kind: "category", name: "변수", colour: "330", custom: "VARIABLE" },
      { kind: "category", name: "내 블록", colour: "300", contents: [
        { kind: "block", type: "my_function_def" },
        { kind: "block", type: "my_function_call" },
        { kind: "block", type: "my_function_def_value", inputs: { RETURN: numberShadow(0) } },
        { kind: "block", type: "my_function_call_value" }
      ] },
      { kind: "category", name: "출력", colour: "300", contents: [
        { kind: "block", type: "serial_print", inputs: { VALUE: textShadow("안녕하세요!") } }
      ] }
    ]
  };

  function init() {
    populateSelects();
    workspace = Blockly.inject("blocklyDiv", {
      toolbox,
      trashcan: true,
      renderer: "zelos",
      move: { scrollbars: true, drag: true, wheel: true },
      zoom: { controls: false, wheel: true, startScale: 0.88, maxScale: 1.5, minScale: 0.42, scaleSpeed: 1.1 },
      grid: { spacing: 22, length: 2, colour: "#dbe4e9", snap: false }
    });
    measurements = window.OneMakerMeasurements.create({
      panel: $('[data-panel="graph"]'), download: downloadBlob
    });
    sketch = window.OneMakerSketch({
      panel: $('[data-panel="sketch"]'), download: downloadBlob,
      portBusy: () => serialConnected || serialOpening || serialDisconnecting,
      uploaded: () => {
        $("#serialMode").value = "raw";
        updateSerialControls();
      }
    });
    bindEvents();
    restoreSidePanel();
    restoreAutosave();
    if (!workspace.getAllBlocks(false).length) loadExample(false);
    refreshCode();
    updateBrowserSupport();
    initPwaInstall();
  }

  function populateSelects() {
    const digitalHtml = digitalFields().map(([label, value]) => `<option value="${value}">${label}</option>`).join("");
    const analogHtml = analogFields().map(([label, value]) => `<option value="${value}">${label}</option>`).join("");
    ["testPin", "testDigitalPin", "motorPin1", "motorPin2", "mp3RxPin", "mp3TxPin"].forEach(id => { $(`#${id}`).innerHTML = digitalHtml; });
    $("#testAnalogPin").innerHTML = analogHtml;
    $("#testPin").value = "13";
    $("#testDigitalPin").value = "2";
    $("#motorPin1").value = "5";
    $("#motorPin2").value = "6";
    $("#mp3RxPin").value = isMega() ? "19" : "10";
    $("#mp3TxPin").value = isMega() ? "18" : "11";
  }

  function bindEvents() {
    workspace.addChangeListener(event => {
      if (event.type === Blockly.Events.SELECTED) selectedBlockId = event.newElementId || null;
      if (event.isUiEvent) return;
      codeDirty = true;
      scheduleCodeRefresh();
      scheduleAutosave();
    });
    $$(".side-tabs [data-tab]").forEach(button => button.addEventListener("click", () => activateTab(button.dataset.tab)));
    $("#sideCollapseBtn").addEventListener("click", toggleSidePanel);
    $("#boardType").addEventListener("change", updateBoardTitle);
    $("#exampleBtn").addEventListener("click", () => loadExample(true));
    $("#saveBtn").addEventListener("click", saveProject);
    $("#openBtn").addEventListener("click", () => $("#openFile").click());
    $("#openFile").addEventListener("change", openProject);
    $("#firmwareBtn").addEventListener("click", openFirmwareDialog);
    $("#megaFirmwareInstall").addEventListener("click", installMegaRuntime);
    $("#pwaInstallBtn").addEventListener("click", installPwa);
    $("#closePwaInstallDialogBtn").addEventListener("click", () => $("#pwaInstallDialog").close());
    $("#confirmPwaInstallDialogBtn").addEventListener("click", () => $("#pwaInstallDialog").close());
    $("#connectBtn").addEventListener("click", toggleSerialConnection);
    $("#serialMode").addEventListener("change", updateSerialControls);
    $("#saveBoardBtn").addEventListener("click", saveProgramToBoard);
    $("#aiRunBtn").addEventListener("click", toggleSpeechRecognition);
    $("#closeSaveBoardDialogBtn").addEventListener("click", () => $("#saveBoardDialog").close());
    $("#stopBtn").addEventListener("click", stopWorkspace);
    $("#undoBtn").addEventListener("click", () => workspace.undo(false));
    $("#redoBtn").addEventListener("click", () => workspace.undo(true));
    $("#copyBtn").addEventListener("click", copySelectedBlock);
    $("#pasteBtn").addEventListener("click", pasteBlock);
    $("#deleteBtn").addEventListener("click", deleteSelectedBlock);
    $("#zoomInBtn").addEventListener("click", () => workspace.zoomCenter(1));
    $("#zoomOutBtn").addEventListener("click", () => workspace.zoomCenter(-1));
    $("#zoomResetBtn").addEventListener("click", () => { workspace.setScale(0.88); Blockly.svgResize(workspace); });
    $("#centerBtn").addEventListener("click", () => workspace.scrollCenter());
    $("#clearBtn").addEventListener("click", clearWorkspace);
    $("#copyCodeBtn").addEventListener("click", copyCode);
    $("#downloadInoBtn").addEventListener("click", downloadIno);
    $("#clearSerialBtn").addEventListener("click", clearSerialOutput);
    $("#clearSpeechChatBtn").addEventListener("click", clearSpeechChat);
    $("#speechChatSendBtn").addEventListener("click", sendSpeechChatCommand);
    $("#speechChatInput").addEventListener("keydown", event => { if (event.key === "Enter") sendSpeechChatCommand(); });
    $("#serialSendBtn").addEventListener("click", sendSerialText);
    $("#serialInput").addEventListener("keydown", event => { if (event.key === "Enter") sendSerialText(); });
    $("#testHighBtn").addEventListener("click", () => sendAction("DW", $("#testPin").value, 1));
    $("#testLowBtn").addEventListener("click", () => sendAction("DW", $("#testPin").value, 0));
    $("#testPwmBtn").addEventListener("click", () => sendAction("PW", $("#testPin").value, clamp($("#testValue").value, 0, 255)));
    $("#readDigitalBtn").addEventListener("click", async () => showTestResult(await requestValue("DR", $("#testDigitalPin").value)));
    $("#readAnalogBtn").addEventListener("click", async () => showTestResult(await requestValue("AR", $("#testAnalogPin").value)));
    $("#motorRunBtn").addEventListener("click", () => sendAction("MOTOR", $("#motorPin1").value, $("#motorPin2").value, clamp($("#motorSpeed").value, -255, 255)));
    $("#motorStopBtn").addEventListener("click", () => sendAction("MOTOR", $("#motorPin1").value, $("#motorPin2").value, 0));
    $("#mp3PlayBtn").addEventListener("click", testMp3Playback);
    $("#mp3StopBtn").addEventListener("click", () => sendAction("MP3STOP"));
    window.addEventListener("beforeunload", () => {
      runCancelled = true;
      if (serialReader) serialReader.cancel().catch(() => {});
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      if (activeSideTab === "code" && codeDirty) scheduleCodeRefresh();
      if (activeSideTab === "serial" && serialDirty) flushSerialOutput();
      Blockly.svgResize(workspace);
    });
    window.addEventListener("resize", () => requestAnimationFrame(() => Blockly.svgResize(workspace)));
    window.addEventListener("orientationchange", () => setTimeout(() => Blockly.svgResize(workspace), 250));
    if ("serial" in navigator) {
      navigator.serial.addEventListener("disconnect", () => closeSerialState());
    }
  }

  function isStandaloneApp() {
    return window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || window.navigator.standalone === true;
  }

  function initPwaInstall() {
    const installButton = $("#pwaInstallBtn");
    const isAndroid = /Android/i.test(navigator.userAgent);
    if (isAndroid && !isStandaloneApp()) installButton.hidden = false;

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      if (!isStandaloneApp()) installButton.hidden = false;
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      installButton.hidden = true;
      toast("OneMaker Arduino Studio가 홈 화면에 설치되었습니다.");
    });

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(error => console.warn("PWA service worker:", error));
      });
    }
  }

  async function installPwa() {
    if (isStandaloneApp()) return toast("이미 앱으로 실행 중입니다.");
    if (!deferredInstallPrompt) {
      $("#pwaInstallDialog").showModal();
      return;
    }
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (choice.outcome !== "accepted") $("#pwaInstallDialog").showModal();
  }

  function activateTab(name) {
    activeSideTab = name;
    $$(".side-tabs [data-tab]").forEach(button => button.classList.toggle("active", button.dataset.tab === name));
    $$(".tab-panel").forEach(panel => panel.classList.toggle("active", panel.dataset.panel === name));
    if (name === "code" && codeDirty) refreshCode();
    if (name === "serial" && serialDirty) flushSerialOutput();
    if (name === "graph") measurements.render();
  }

  function restoreSidePanel() {
    setSidePanelCollapsed(localStorage.getItem(SIDE_PANEL_KEY) === "1", false);
  }

  function toggleSidePanel() {
    setSidePanelCollapsed(!$(".app-shell").classList.contains("side-collapsed"));
  }

  function setSidePanelCollapsed(collapsed, persist = true) {
    const shell = $(".app-shell");
    const button = $("#sideCollapseBtn");
    shell.classList.toggle("side-collapsed", collapsed);
    button.setAttribute("aria-expanded", String(!collapsed));
    button.setAttribute("aria-label", collapsed ? "오른쪽 패널 펼치기" : "오른쪽 패널 접기");
    button.title = collapsed ? "오른쪽 패널 펼치기" : "오른쪽 패널 접기";
    button.querySelector(".collapse-label").textContent = collapsed ? "펼치기" : "접기";
    if (persist) localStorage.setItem(SIDE_PANEL_KEY, collapsed ? "1" : "0");
    requestAnimationFrame(() => {
      Blockly.svgResize(workspace);
      setTimeout(() => Blockly.svgResize(workspace), 240);
    });
  }

  function updateBoardTitle() {
    const names = {
      uno: "Arduino UNO R3",
      nano: "Arduino Nano",
      nanoOldBootloader: "Arduino Nano 구형 부트로더",
      mega: "Arduino Mega 2560"
    };
    $("#boardTitle").textContent = names[$("#boardType").value];
    $("#boardChip").textContent = isMega() ? "ATmega2560" : "ATmega328P";
    $("#classicBoardPinout").hidden = isMega();
    $("#classicBoardPinout").style.display = isMega() ? "none" : "";
    $("#megaBoardPinout").hidden = !isMega();
    populateSelects();
    codeDirty = true;
    scheduleCodeRefresh();
    scheduleAutosave();
  }

  function updateBrowserSupport() {
    const directCh340 = Boolean(window.OneMakerCH340?.isAndroid && window.OneMakerCH340?.supported && window.OneMakerCH340?.serial);
    const supported = "serial" in navigator || directCh340;
    const speechSupported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    const androidCh340 = window.OneMakerCH340?.active || directCh340;
    $("#connectBtn").disabled = !supported;
    $("#saveBoardBtn").disabled = !supported;
    $("#aiRunBtn").disabled = !supported;
    if (androidCh340) {
      $("#connectBtn").lastChild.textContent = "② CH340 USB 연결";
      $("#connectionStatus").textContent = `Android CH340 준비${window.OneMakerCH340.active ? "" : " · 직접 연결"}`;
    } else if (!supported) {
      $("#connectionStatus").textContent = "Chrome·Edge 필요";
    }
    if (!speechSupported) $("#aiSpeechStatus").textContent = "음성인식은 지원되지 않지만 AI 채팅 탭에서 명령을 입력할 수 있습니다.";
  }

  function openFirmwareDialog() {
    if (!("serial" in navigator)) return toast("Chrome에서 USB 기능을 사용할 수 없습니다.");
    if (serialConnected) return toast("먼저 USB 연결을 끊은 뒤 런타임을 설치하세요.");
    $("#firmwareDialog").showModal();
  }

  async function installMegaRuntime() {
    const button = $("#megaFirmwareInstall");
    const status = $("#megaFirmwareStatus");
    if (!navigator.serial || window.OneMakerCH340?.isAndroid) {
      status.textContent = "Mega 런타임은 PC Chrome 또는 Edge에서 설치하세요.";
      return;
    }
    if (serialConnected || serialOpening || serialDisconnecting) {
      status.textContent = "USB 시리얼 연결을 먼저 끊어 주세요.";
      return;
    }
    button.disabled = true;
    try {
      const port = await navigator.serial.requestPort({ filters: USB_SERIAL_FILTERS });
      const hex = await fetch("./firmware/onemaker_runtime-mega-1.2.0.hex", { cache: "no-store" });
      if (!hex.ok) throw new Error("Mega 펌웨어가 아직 배포되지 않았습니다.");
      await window.OneMakerMegaUploader.upload(port, await hex.text(), percent => {
        status.textContent = `Mega 런타임 설치·검증 중 ${percent}%`;
      });
      $("#boardType").value = "mega";
      updateBoardTitle();
      status.textContent = "Mega 런타임 설치 완료. 창을 닫고 ② USB 연결을 누르세요.";
    } catch (error) {
      status.textContent = error.name === "NotFoundError" ? "USB 포트 선택이 취소되었습니다." : error.message;
    } finally {
      button.disabled = false;
    }
  }

  const VM = Object.freeze({
    END: 0, WAIT: 1, SET_VAR: 2, CHANGE_VAR: 3, DIGITAL_WRITE: 4, PWM_WRITE: 5,
    MOTOR: 6, SERVO: 7, TONE: 8, NO_TONE: 9, LCD_BEGIN: 10, LCD_PRINT: 11,
    LCD_CLEAR: 12, NEO_BEGIN: 13, NEO_SET: 14, NEO_CLEAR: 15, MP3_BEGIN: 16,
    MP3_PLAY: 17, MP3_VOLUME: 18, MP3_STOP: 19, BT_BEGIN: 20, BT_SEND: 21,
    SERIAL_PRINT: 22, JUMP: 23, JUMP_IF_FALSE: 24, REPEAT_START: 25, REPEAT_END: 26,
    BT_SEND_RAW: 27, BT_SET_NAME: 28, OLED_BEGIN: 29, OLED_PRINT: 30, OLED_CLEAR: 31,
    HUSKY_ALGORITHM: 32, TONE_HOLD: 33, SERVO_SWEEP: 34, NEO_STRIP_BEGIN: 35, NEO_STRIP_SET: 36, NEO_STRIP_CLEAR: 37
  });

  const EX = Object.freeze({
    NUMBER: 1, TEXT: 2, VARIABLE: 3, ANALOG: 4, DIGITAL: 5, BUTTON: 6,
    ULTRASONIC: 7, DHT: 8, DUST: 9, BT_AVAILABLE: 10, BT_READ: 11,
    HUSKY_SEEN: 12, HUSKY_X: 13, HUSKY_Y: 14, HUSKY_WIDTH: 15, HUSKY_HEIGHT: 16, TTP229: 17, PIANO: 18,
    ADD: 20, SUBTRACT: 21, MULTIPLY: 22, DIVIDE: 23, POWER: 24,
    EQUAL: 30, NOT_EQUAL: 31, LESS: 32, LESS_EQUAL: 33, GREATER: 34,
    GREATER_EQUAL: 35, AND: 40, OR: 41, NOT: 42, CONCAT: 43, BT_ITEM: 44, INTEGER: 45, RANDOM: 46, MAP: 47
  });

  class ByteWriter {
    constructor() {
      this.bytes = [];
    }

    get position() {
      return this.bytes.length;
    }

    u8(value) {
      this.bytes.push(Number(value) & 0xff);
    }

    u16(value) {
      this.u8(value);
      this.u8(Number(value) >> 8);
    }

    f32(value) {
      const buffer = new ArrayBuffer(4);
      new DataView(buffer).setFloat32(0, Number(value) || 0, true);
      this.bytes.push(...new Uint8Array(buffer));
    }

    append(values) {
      this.bytes.push(...values);
    }

    patchU16(position, value) {
      this.bytes[position] = value & 0xff;
      this.bytes[position + 1] = (value >> 8) & 0xff;
    }
  }

  function compileExpression(block, context) {
    const writer = new ByteWriter();
    writeExpressionValue(writer, block, context);
    if (writer.position > 255) throw new Error("수식이나 한 개의 출력 문장이 너무 깁니다.");
    // The board evaluates postfix expressions with eight temporary values.
    // Reject over-deep nested maps instead of silently dropping operands.
    let depth = 0;
    for (let index = 0; index < writer.bytes.length; index++) {
      const opcode = writer.bytes[index];
      if (opcode === EX.NUMBER) { index += 4; depth++; }
      else if (opcode === EX.TEXT) { index += 1 + writer.bytes[index + 1]; depth++; }
      else if ([EX.VARIABLE, EX.ANALOG, EX.DIGITAL, EX.BUTTON].includes(opcode)) { index++; depth++; }
      else if ([EX.ULTRASONIC, EX.DUST, EX.TTP229].includes(opcode)) { index += 2; depth++; }
      else if (opcode === EX.DHT) { index += 3; depth++; }
      else if ([EX.BT_AVAILABLE, EX.BT_READ].includes(opcode)) depth++;
      else if (opcode === EX.PIANO) index++;
      else if (opcode === EX.MAP) depth -= 4;
      else if (![EX.NOT, EX.INTEGER, EX.HUSKY_SEEN, EX.HUSKY_X, EX.HUSKY_Y, EX.HUSKY_WIDTH, EX.HUSKY_HEIGHT].includes(opcode)) depth--;
      if (depth > 8) throw new Error("보드 저장 수식이 너무 깊습니다. 일부 계산을 변수에 먼저 저장해주세요.");
    }
    return [writer.position, ...writer.bytes];
  }

  function writeTextValue(writer, value) {
    const bytes = [...new TextEncoder().encode(String(value ?? ""))];
    if (bytes.length > 120) throw new Error("한 개의 텍스트는 UTF-8 기준 120바이트까지 저장할 수 있습니다.");
    writer.u8(EX.TEXT);
    writer.u8(bytes.length);
    writer.append(bytes);
  }

  function writeExpressionValue(writer, block, context) {
    if (!block) {
      writer.u8(EX.NUMBER);
      writer.f32(0);
      return;
    }
    const binary = (leftName, rightName, opcode) => {
      writeExpressionValue(writer, inputBlock(block, leftName), context);
      writeExpressionValue(writer, inputBlock(block, rightName), context);
      writer.u8(opcode);
    };
    switch (block.type) {
      case "math_number":
        writer.u8(EX.NUMBER);
        writer.f32(block.getFieldValue("NUM"));
        return;
      case "text":
        writeTextValue(writer, block.getFieldValue("TEXT"));
        return;
      case "logic_boolean":
        writer.u8(EX.NUMBER);
        writer.f32(block.getFieldValue("BOOL") === "TRUE" ? 1 : 0);
        return;
      case "variables_get":
        writer.u8(EX.VARIABLE);
        writer.u8(variableIndex(block, context));
        return;
      case "operator_integer":
        writeExpressionValue(writer, inputBlock(block, "VALUE"), context);
        writer.u8(EX.INTEGER);
        return;
      case "operator_random": binary("FROM", "TO", EX.RANDOM); return;
      case "operator_join": binary("A", "B", EX.CONCAT); return;
      case "operator_map":
        for (const name of ["VALUE", "IN_MIN", "IN_MAX", "OUT_MIN", "OUT_MAX"]) writeExpressionValue(writer, inputBlock(block, name), context);
        writer.u8(EX.MAP);
        return;
      case "math_arithmetic":
        binary("A", "B", {
          ADD: EX.ADD, MINUS: EX.SUBTRACT, MULTIPLY: EX.MULTIPLY,
          DIVIDE: EX.DIVIDE, POWER: EX.POWER
        }[block.getFieldValue("OP")] ?? EX.ADD);
        return;
      case "logic_compare":
        binary("A", "B", {
          EQ: EX.EQUAL, NEQ: EX.NOT_EQUAL, LT: EX.LESS, LTE: EX.LESS_EQUAL,
          GT: EX.GREATER, GTE: EX.GREATER_EQUAL
        }[block.getFieldValue("OP")] ?? EX.EQUAL);
        return;
      case "logic_operation":
        binary("A", "B", block.getFieldValue("OP") === "AND" ? EX.AND : EX.OR);
        return;
      case "logic_negate":
        writeExpressionValue(writer, inputBlock(block, "BOOL"), context);
        writer.u8(EX.NOT);
        return;
      case "text_join": {
        const inputs = [];
        for (let index = 0; block.getInput(`ADD${index}`); index++) inputs.push(inputBlock(block, `ADD${index}`));
        if (!inputs.length) return writeTextValue(writer, "");
        writeExpressionValue(writer, inputs[0], context);
        for (let index = 1; index < inputs.length; index++) {
          writeExpressionValue(writer, inputs[index], context);
          writer.u8(EX.CONCAT);
        }
        return;
      }
      case "sensor_analog":
      case "sensor_light":
      case "sensor_soil":
      case "pin_analog_read":
        writer.u8(EX.ANALOG);
        writer.u8(block.getFieldValue("PIN"));
        return;
      case "pin_digital_read":
        writer.u8(EX.DIGITAL);
        writer.u8(block.getFieldValue("PIN"));
        return;
      case "sensor_button":
      case "sensor_push_button":
      case "sensor_tact_button":
        writer.u8(EX.BUTTON);
        writer.u8(block.getFieldValue("PIN"));
        return;
      case "ttp229_key":
        if (block.getFieldValue("SCL") === block.getFieldValue("SDO")) throw new Error("TTP229의 SCL과 SDO는 서로 다른 핀을 선택하세요.");
        writer.u8(EX.TTP229); writer.u8(block.getFieldValue("SCL")); writer.u8(block.getFieldValue("SDO")); return;
      case "piano_frequency":
        writeExpressionValue(writer, inputBlock(block, "KEY"), context);
        writer.u8(EX.PIANO); writer.u8(block.getFieldValue("HIGH")); return;
      case "sensor_ultrasonic":
        writer.u8(EX.ULTRASONIC);
        writer.u8(block.getFieldValue("TRIG"));
        writer.u8(block.getFieldValue("ECHO"));
        return;
      case "sensor_dht":
      case "sensor_dht_simple":
        writer.u8(EX.DHT);
        writer.u8(block.getFieldValue("PIN"));
        writer.u8(dhtSensorType(block));
        writer.u8(block.getFieldValue("FIELD") === "humidity" ? 1 : 0);
        return;
      case "sensor_dust":
        writer.u8(EX.DUST);
        writer.u8(block.getFieldValue("LED_PIN"));
        writer.u8(block.getFieldValue("ANALOG_PIN"));
        return;
      case "husky_seen":
        writeExpressionValue(writer, inputBlock(block, "ID"), context);
        writer.u8(EX.HUSKY_SEEN);
        return;
      case "husky_value":
        writeExpressionValue(writer, inputBlock(block, "ID"), context);
        writer.u8({ x: EX.HUSKY_X, y: EX.HUSKY_Y, width: EX.HUSKY_WIDTH, height: EX.HUSKY_HEIGHT }[block.getFieldValue("FIELD")] || EX.HUSKY_X);
        return;
      case "bt_available":
        writer.u8(EX.BT_AVAILABLE);
        return;
      case "bt_read":
        writer.u8(EX.BT_READ);
        return;
      case "bt_received_item":
        writeExpressionValue(writer, inputBlock(block, "COUNT"), context);
        writeExpressionValue(writer, inputBlock(block, "INDEX"), context);
        writer.u8(EX.BT_ITEM);
        return;
      case "bt_value_equals":
        writer.u8(EX.BT_READ);
        writeExpressionValue(writer, inputBlock(block, "VALUE"), context);
        writer.u8(EX.EQUAL);
        return;
      case "my_function_call_value": {
        const definition = context.valueFunctions.get(block.getFieldValue("NAME"));
        if (!definition) {
          writer.u8(EX.NUMBER);
          writer.f32(0);
          return;
        }
        if (definition.getInputTargetBlock("DO")) {
          throw new Error(`값 내 블록 ‘${block.getFieldValue("NAME")}’의 실행 부분은 저장 모드에서 사용할 수 없습니다.`);
        }
        if (context.functionDepth >= 12) throw new Error("내 블록 호출이 너무 깊습니다.");
        context.functionDepth++;
        writeExpressionValue(writer, definition.getInputTargetBlock("RETURN"), context);
        context.functionDepth--;
        return;
      }
      default:
        writer.u8(EX.NUMBER);
        writer.f32(0);
    }
  }

  function writeCompiledExpression(writer, block, context) {
    writer.append(compileExpression(block, context));
  }

  function variableIndex(block, context) {
    const key = variableKey(block);
    if (!context.variables.has(key)) {
      if (context.variables.size >= 8) throw new Error("보드 저장 모드에서는 변수를 최대 8개 사용할 수 있습니다.");
      context.variables.set(key, context.variables.size);
    }
    return context.variables.get(key);
  }

  function compileStatementChain(firstBlock, writer, context) {
    let block = firstBlock;
    while (block) {
      compileStatement(block, writer, context);
      block = block.getNextBlock();
    }
  }

  function compileSetupChain(firstBlock, writer, context) {
    let block = firstBlock;
    while (block) {
      if (block.type === "control_forever") {
        const body = block.getInputTargetBlock("DO");
        if (body) context.foreverBodies.push(body);
        return;
      }
      compileStatement(block, writer, context);
      block = block.getNextBlock();
    }
  }

  function compileStatement(block, writer, context) {
    const expression = name => writeCompiledExpression(writer, inputBlock(block, name), context);
    const numberExpression = value => {
      const compiled = new ByteWriter();
      compiled.u8(EX.NUMBER);
      compiled.f32(value);
      writer.u8(compiled.position);
      writer.append(compiled.bytes);
    };
    const scaledNeoChannel = base => {
      if (!base) return numberExpression(0);
      const compiled = new ByteWriter();
      writeExpressionValue(compiled, inputBlock(block, "BRIGHTNESS"), context);
      if (base !== 255) {
        compiled.u8(EX.NUMBER);
        compiled.f32(base / 255);
        compiled.u8(EX.MULTIPLY);
      }
      writer.u8(compiled.position);
      writer.append(compiled.bytes);
    };
    const pin = name => writer.u8(block.getFieldValue(name));
    switch (block.type) {
      case "control_stop": {
        // Park on a yielding WAIT/JUMP using existing runtime instructions.
        // END would restart the loop, while a self-jump alone would busy-spin.
        const halt = writer.position;
        writer.u8(VM.WAIT); numberExpression(0.1);
        writer.u8(VM.JUMP); writer.u16(halt);
        return;
      }
      case "control_wait":
        writer.u8(VM.WAIT); expression("SECONDS"); return;
      case "control_forever": {
        const start = writer.position;
        compileStatementChain(block.getInputTargetBlock("DO"), writer, context);
        writer.u8(VM.JUMP); writer.u16(start);
        return;
      }
      case "controls_repeat_ext": {
        writer.u8(VM.REPEAT_START);
        expression("TIMES");
        const endPatch = writer.position;
        writer.u16(0);
        const body = writer.position;
        compileStatementChain(block.getInputTargetBlock("DO"), writer, context);
        writer.u8(VM.REPEAT_END);
        writer.u16(body);
        writer.patchU16(endPatch, writer.position);
        return;
      }
      case "controls_if": {
        const endPatches = [];
        let index = 0;
        while (block.getInput(`IF${index}`)) {
          writer.u8(VM.JUMP_IF_FALSE);
          writeCompiledExpression(writer, block.getInputTargetBlock(`IF${index}`), context);
          const nextPatch = writer.position;
          writer.u16(0);
          compileStatementChain(block.getInputTargetBlock(`DO${index}`), writer, context);
          writer.u8(VM.JUMP);
          endPatches.push(writer.position);
          writer.u16(0);
          writer.patchU16(nextPatch, writer.position);
          index++;
        }
        if (block.getInput("ELSE")) compileStatementChain(block.getInputTargetBlock("ELSE"), writer, context);
        for (const patch of endPatches) writer.patchU16(patch, writer.position);
        return;
      }
      case "variables_set":
        writer.u8(VM.SET_VAR); writer.u8(variableIndex(block, context)); expression("VALUE"); return;
      case "math_change":
        writer.u8(VM.CHANGE_VAR); writer.u8(variableIndex(block, context)); expression("DELTA"); return;
      case "pin_digital_write":
      case "led_digital":
      case "dc_motor_digital":
        writer.u8(VM.DIGITAL_WRITE); pin("PIN"); writer.u8(block.getFieldValue("STATE")); return;
      case "pin_pwm_write":
      case "led_pwm":
      case "dc_motor_pwm":
        writer.u8(VM.PWM_WRITE); pin("PIN"); expression("VALUE"); return;
      case "motor_set":
        writer.u8(VM.MOTOR); pin("IN1"); pin("IN2"); expression("SPEED"); return;
      case "motor_stop":
        writer.u8(VM.MOTOR); pin("IN1"); pin("IN2");
        writeCompiledExpression(writer, null, context); return;
      case "stepper_28byj_rotate": {
        const rpm = Math.max(1, Math.min(15, Number(block.getFieldValue("RPM")) || 10));
        const phases = block.getFieldValue("DIRECTION") === "-1" ? [9, 12, 6, 3] : [9, 3, 6, 12];
        writer.u8(VM.REPEAT_START);
        const repeats = new ByteWriter();
        writeExpressionValue(repeats, inputBlock(block, "ANGLE"), context);
        repeats.u8(EX.NUMBER); repeats.f32(64); repeats.u8(EX.MULTIPLY);
        repeats.u8(EX.NUMBER); repeats.f32(45); repeats.u8(EX.DIVIDE);
        writer.u8(repeats.position); writer.append(repeats.bytes);
        const endPatch = writer.position; writer.u16(0);
        const body = writer.position;
        for (const phase of phases) {
          for (let bit = 0; bit < 4; bit++) {
            writer.u8(VM.DIGITAL_WRITE); writer.u8(8 + bit); writer.u8((phase >> bit) & 1);
          }
          writer.u8(VM.WAIT); numberExpression(0.029297 / rpm);
        }
        writer.u8(VM.REPEAT_END); writer.u16(body);
        writer.patchU16(endPatch, writer.position);
        return;
      }
      case "stepper_28byj_release":
        for (let pinNumber = 8; pinNumber <= 11; pinNumber++) {
          writer.u8(VM.DIGITAL_WRITE); writer.u8(pinNumber); writer.u8(0);
        }
        return;
      case "servo_write":
        writer.u8(VM.SERVO); pin("PIN"); expression("ANGLE"); return;
      case "servo_write_for":
        writer.u8(VM.SERVO_SWEEP); pin("PIN");
        expression("FROM"); expression("TO"); expression("SECONDS"); return;
      case "servo_detach":
        writer.u8(VM.SERVO); pin("PIN"); numberExpression(-1); return;
      case "buzzer_hold":
        writer.u8(VM.TONE_HOLD); pin("PIN"); expression("FREQ"); return;
      case "buzzer_note":
        writer.u8(VM.TONE); pin("PIN"); numberExpression(Number(block.getFieldValue("NOTE"))); numberExpression(Number(block.getFieldValue("SECONDS")));
        writer.u8(VM.WAIT); numberExpression(Number(block.getFieldValue("SECONDS"))); return;
      case "buzzer_tone":
        writer.u8(VM.TONE); pin("PIN"); expression("FREQ"); expression("SECONDS"); return;
      case "buzzer_stop":
        writer.u8(VM.NO_TONE); pin("PIN"); return;
      case "lcd_begin": {
        const [columns, rows] = block.getFieldValue("SIZE").split("x");
        writer.u8(VM.LCD_BEGIN); pin("ADDRESS"); writer.u8(columns); writer.u8(rows); return;
      }
      case "lcd_print":
        writer.u8(VM.LCD_PRINT); expression("ROW"); expression("COL"); expression("VALUE"); return;
      case "lcd_clear":
        writer.u8(VM.LCD_CLEAR); return;
      case "oled_begin":
        writer.u8(VM.OLED_BEGIN); pin("ADDRESS"); writer.u8(block.getFieldValue("SIZE") || 1); return;
      case "oled_print":
        writer.u8(VM.OLED_PRINT); expression("ROW"); expression("COL"); expression("VALUE"); return;
      case "oled_clear":
        writer.u8(VM.OLED_CLEAR); return;
      case "husky_algorithm":
        writer.u8(VM.HUSKY_ALGORITHM); writer.u8(block.getFieldValue("ALGORITHM")); return;
      case "neo_strip_begin":
      case "neo_strip_set":
      case "neo_strip_clear":
        if (!isMega()) throw new Error("네오픽셀 채널 블록은 Arduino Mega 2560에서 사용하세요.");
        writer.u8(block.type === "neo_strip_begin" ? VM.NEO_STRIP_BEGIN : block.type === "neo_strip_set" ? VM.NEO_STRIP_SET : VM.NEO_STRIP_CLEAR);
        pin("CHANNEL");
        if (block.type === "neo_strip_begin") { pin("PIN"); expression("COUNT"); }
        if (block.type === "neo_strip_set") for (const key of ["INDEX", "R", "G", "B"]) expression(key);
        return;
      case "neo_begin":
        writer.u8(VM.NEO_BEGIN); pin("PIN"); expression("COUNT"); return;
      case "neo_set":
        writer.u8(VM.NEO_SET); expression("INDEX"); expression("R"); expression("G"); expression("B"); return;
      case "neo_fill": {
        const [red, green, blue] = block.getFieldValue("COLOR").split(",").map(Number);
        writer.u8(VM.NEO_SET); numberExpression(255);
        scaledNeoChannel(red); scaledNeoChannel(green); scaledNeoChannel(blue); return;
      }
      case "neo_clear":
        writer.u8(VM.NEO_CLEAR); return;
      case "mp3_begin":
        if (block.getFieldValue("RX") === block.getFieldValue("TX")) {
          throw new Error("DFPlayer RX와 TX는 서로 다른 핀을 선택하세요.");
        }
        writer.u8(VM.MP3_BEGIN); pin("RX"); pin("TX"); expression("VOLUME"); return;
      case "mp3_play":
        writer.u8(VM.MP3_PLAY); expression("TRACK"); return;
      case "mp3_play_for":
        writer.u8(VM.MP3_PLAY); expression("TRACK");
        writer.u8(VM.WAIT); expression("SECONDS");
        writer.u8(VM.MP3_STOP); return;
      case "mp3_volume":
        writer.u8(VM.MP3_VOLUME); expression("VOLUME"); return;
      case "mp3_stop":
        writer.u8(VM.MP3_STOP); return;
      case "bt_begin":
        if (block.getFieldValue("RX") === block.getFieldValue("TX")) {
          throw new Error("Bluetooth RX와 TX는 서로 다른 핀을 선택하세요.");
        }
        writer.u8(VM.BT_BEGIN); pin("RX"); pin("TX"); writer.u16(block.getFieldValue("BAUD")); return;
      case "bt_send":
        writer.u8(VM.BT_SEND); expression("VALUE"); return;
      case "bt_send_many":
        writer.u8(VM.BT_SEND_RAW); expression("VALUE"); return;
      case "bt_set_name":
        writer.u8(VM.BT_SET_NAME); writer.u8(block.getFieldValue("MODE")); expression("NAME"); return;
      case "serial_print":
        writer.u8(VM.SERIAL_PRINT); expression("VALUE"); return;
      case "my_function_call": {
        const definition = context.functions.get(block.getFieldValue("NAME"));
        if (!definition) return;
        if (context.functionDepth >= 12) throw new Error("내 블록 호출이 너무 깊습니다.");
        context.functionDepth++;
        compileStatementChain(definition.getInputTargetBlock("DO"), writer, context);
        context.functionDepth--;
        return;
      }
      default:
        if (!["my_function_def", "my_function_def_value"].includes(block.type)) {
          throw new Error(`‘${block.type}’ 블록은 아직 보드 저장 모드에서 지원되지 않습니다.`);
        }
    }
  }

  function compileStoredProgram() {
    if (workspace.getAllBlocks(false).some(block => block.type.startsWith("speech_"))) {
      throw new Error("AI 음성·채팅 블록은 브라우저에서 실행합니다. USB를 연결하고 ‘④ AI 음성 실행’ 또는 AI 채팅을 사용하세요.");
    }
    const context = {
      variables: new Map(),
      functions: new Map(),
      valueFunctions: new Map(),
      functionDepth: 0,
      foreverBodies: []
    };
    for (const block of workspace.getAllBlocks(false)) {
      if (block.type === "my_function_def") context.functions.set(block.getFieldValue("NAME"), block);
      if (block.type === "my_function_def_value") context.valueFunctions.set(block.getFieldValue("NAME"), block);
    }
    const topBlocks = workspace.getTopBlocks(true);
    const starts = topBlocks.filter(block => block.type === "arduino_start");
    const loops = topBlocks.filter(block => block.type === "arduino_loop");
    if (!starts.length && !loops.length) throw new Error("‘시작하면’ 또는 ‘계속 실행’ 블록을 추가하세요.");

    const writer = new ByteWriter();
    for (const block of starts) compileSetupChain(block.getNextBlock(), writer, context);
    writer.u8(VM.END);
    const setupLength = writer.position;
    for (const body of context.foreverBodies) compileStatementChain(body, writer, context);
    for (const block of loops) compileStatementChain(block.getNextBlock(), writer, context);
    writer.u8(VM.END);
    if (writer.position > programLimit()) {
      throw new Error(`프로그램이 ${writer.position}바이트입니다. 선택 보드 저장 한도 ${programLimit()}바이트보다 ${writer.position - programLimit()}바이트 줄여주세요.`);
    }
    return { bytes: writer.bytes, setupLength };
  }

  function bytesToHex(bytes) {
    return bytes.map(value => value.toString(16).padStart(2, "0")).join("");
  }

  function waitForSerialLine(predicate, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject };
      waiter.timer = setTimeout(() => {
        const index = lineWaiters.indexOf(waiter);
        if (index >= 0) lineWaiters.splice(index, 1);
        reject(new Error("보드의 응답 시간이 초과되었습니다."));
      }, timeout);
      lineWaiters.push(waiter);
    });
  }

  function setSaveBoardResult(state, message) {
    const result = $("#saveBoardResult");
    result.dataset.state = state;
    result.textContent = message;
  }

  async function saveProgramToBoard() {
    const dialog = $("#saveBoardDialog");
    const closeButton = $("#closeSaveBoardDialogBtn");
    const chip = dialog.querySelector(".upload-chip");
    if (workspace.getAllBlocks(false).some(block => block.type.startsWith("speech_"))) {
      dialog.showModal();
      chip.textContent = "AI는 브라우저에서 실행";
      closeButton.disabled = false;
      $("#saveBoardProgress").value = 100;
      $("#saveBoardTitle").textContent = "AI 음성·채팅 프로젝트 실행 안내";
      $("#saveBoardMessage").textContent = "AI 명령은 브라우저에서 처리하므로 Arduino에 저장하지 않습니다. 런타임 설치 후 USB를 연결하고 음성 실행 또는 AI 채팅 입력을 사용하세요.";
      setSaveBoardResult("success", "① 런타임 설치(보드당 1회) → ② USB 연결 → ④ AI 음성 실행 또는 AI 채팅");
      return;
    }
    if (!serialConnected) return toast("먼저 ② USB 연결을 눌러 보드와 연결하세요.");
    dialog.showModal();
    chip.textContent = "USB 없이 단독 실행";
    closeButton.disabled = true;
    $("#saveBoardProgress").value = 2;
    $("#saveBoardTitle").textContent = "블록 프로그램 준비 중";
    $("#saveBoardMessage").textContent = "블록을 보드용 명령으로 바꾸고 있습니다.";
    setSaveBoardResult("working", "USB 연결을 유지하세요.");

    try {
      await ensureRuntime();
      if (runtimeVersion !== expectedRuntimeVersion()) {
        throw new Error(`현재 런타임은 ${runtimeVersion || "이전 버전"}입니다. USB 연결을 끊고 ① 런타임 설치에서 ${expectedRuntimeVersion()}을 다시 설치하세요.`);
      }
      const program = compileStoredProgram();
      const checksum = program.bytes.reduce((sum, value) => (sum + value) & 0xffff, 0);
      $("#saveBoardTitle").textContent = "보드에 저장 중";
      $("#saveBoardMessage").textContent = `${program.bytes.length}바이트 프로그램을 EEPROM으로 보내고 있습니다.`;
      $("#saveBoardProgress").value = 8;

      let response = waitForSerialLine(line => line === "PROGRAM_READY");
      await sendLine(`P,BEGIN,${program.bytes.length},${program.setupLength},${checksum}`);
      await response;

      const chunkSize = 48;
      for (let offset = 0; offset < program.bytes.length; offset += chunkSize) {
        const chunk = program.bytes.slice(offset, offset + chunkSize);
        const end = offset + chunk.length;
        response = waitForSerialLine(line => line === `PROGRAM_DATA,${end}`, 6000);
        await sendLine(`P,DATA,${offset},${bytesToHex(chunk)}`);
        await response;
        $("#saveBoardProgress").value = 10 + Math.round(end / program.bytes.length * 82);
      }

      response = waitForSerialLine(line => line === `SAVED,${program.bytes.length}`, 8000);
      await sendLine("P,SAVE");
      await response;
      $("#saveBoardProgress").value = 100;
      $("#saveBoardTitle").textContent = "저장 및 실행 완료";
      $("#saveBoardMessage").textContent = "이제 USB를 분리해도 전원을 켜면 프로그램이 자동으로 실행됩니다.";
      setSaveBoardResult("success", `저장 크기 ${program.bytes.length}/${programLimit()}바이트 · I²C LCD, OLED, 네오픽셀, MP3, Bluetooth 포함`);
      toast("보드에 저장했습니다. 프로그램이 바로 실행됩니다.");
    } catch (error) {
      console.error(error);
      $("#saveBoardTitle").textContent = "저장 실패";
      $("#saveBoardMessage").textContent = error.message;
      setSaveBoardResult("error", "USB 연결과 런타임 버전을 확인한 뒤 다시 시도하세요.");
      toast(error.message);
    } finally {
      closeButton.disabled = false;
    }
  }

  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove("show"), 2800);
  }

  const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, Number(value) || 0));

  function withTimeout(promise, milliseconds, message) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(message);
        error.code = "TIMEOUT";
        reject(error);
      }, milliseconds);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  async function executionSleep(milliseconds) {
    const deadline = Date.now() + Math.max(0, milliseconds);
    while (!runCancelled && Date.now() < deadline) {
      await sleep(Math.min(100, deadline - Date.now()));
    }
  }

  async function yieldToBrowser(force = false) {
    executionSliceSteps++;
    const now = performance.now();
    if (!executionSliceStarted) executionSliceStarted = now;
    if (!force && executionSliceSteps < EXECUTION_SLICE_STEPS && now - executionSliceStarted < EXECUTION_SLICE_MS) return;
    executionSliceSteps = 0;
    executionSliceStarted = performance.now();
    await sleep(0);
  }

  async function toggleSerialConnection() {
    if (serialDisconnecting || serialOpening || sketch?.isUploading()) return;
    if (serialConnected) {
      await disconnectSerial();
      return;
    }
    const serialApi = preferredSerialApi();
    if (!serialApi) return toast("Android Chrome의 USB 권한을 확인해주세요.");
    serialOpening = true;
    rawSerial = $("#serialMode").value === "raw";
    updateSerialControls();
    try {
      const baudRate = rawSerial ? Number($("#serialBaud").value) : 115200;
      serialPort = rawSerial ? await serialApi.requestPort() : await requestProjectSerialPort(serialApi);
      await serialPort.open({ baudRate, bufferSize: 1024 });
      serialWriter = serialPort.writable.getWriter();
      serialConnected = true;
      serialSession++;
      serialWriteQueue = Promise.resolve();
      runtimeReady = false;
      runtimeVersion = "";
      serialTransport = detectSerialTransport(serialPort);
      setConnected(true);
      readSerialLoop();
      if (rawSerial) {
        toast(`일반 시리얼 연결 완료 · ${baudRate} bps`);
        return;
      }
      const deadline = Date.now() + 8000;
      while (!runtimeReady && Date.now() < deadline) {
        if (serialTransport === "usb") await sendLine("PING", true);
        else await sendLine("\x1ePING", true);
        await sleep(430);
      }
      if (!runtimeReady) throw new Error("OneMaker 런타임 응답이 없습니다. 먼저 런타임을 다시 설치하세요.");
      if (runtimeVersion !== expectedRuntimeVersion()) {
        toast(`현재 런타임 ${runtimeVersion || "확인 불가"} · ${expectedRuntimeVersion()} 재설치가 필요합니다.`);
        if (!$("#firmwareDialog").open) $("#firmwareDialog").showModal();
      } else {
        const simultaneousBluetooth = serialTransport === "usb" && projectUsesBluetooth()
          ? " · Bluetooth 모듈 동시 사용"
          : "";
        toast(`${serialTransport === "bluetooth" ? "Bluetooth COM" : "USB"} · OneMaker Runtime ${runtimeVersion} 연결 완료${simultaneousBluetooth}`);
      }
    } catch (error) {
      console.error(error);
      if (error.name === "NotFoundError" && window.OneMakerCH340?.isAndroid) {
        toast("USB 장치를 찾지 못했습니다. OTG 젠더·데이터 케이블을 다시 연결한 뒤 CH340 USB 연결을 눌러주세요.");
      } else if (error.name !== "NotFoundError") {
        toast(formatUsbError(error));
      }
      await disconnectSerial().catch(() => {});
    } finally {
      serialOpening = false;
      updateSerialControls();
    }
  }

  function updateSerialControls() {
    const busy = serialConnected || serialOpening;
    $("#serialMode").disabled = busy;
    $("#serialBaud").disabled = busy || $("#serialMode").value !== "raw";
  }

  function preferredSerialApi() {
    const ch340 = window.OneMakerCH340;
    if (ch340?.isAndroid && ch340?.supported && ch340?.serial) return ch340.serial;
    return navigator.serial || null;
  }

  function projectUsesBluetooth() {
    return Boolean(workspace?.getAllBlocks(false).some(block => block.type.startsWith("bt_")));
  }

  function requestProjectSerialPort(serialApi) {
    const nativeWebSerial = typeof navigator !== "undefined" && serialApi === navigator.serial;
    // A Bluetooth program needs the HC-05/HC-06 radio free for its own data.
    // Filtering the chooser prevents accidentally opening its Bluetooth COM port.
    if (nativeWebSerial && projectUsesBluetooth()) {
      return serialApi.requestPort({ filters: USB_SERIAL_FILTERS });
    }
    return serialApi.requestPort();
  }

  function isCh340Port(port) {
    return Boolean(window.OneMakerCH340?.CH340Port && port instanceof window.OneMakerCH340.CH340Port);
  }

  function detectSerialTransport(port) {
    if (isCh340Port(port) || window.OneMakerCH340?.active) return "usb";
    const info = port?.getInfo?.() || {};
    if (info.usbVendorId !== undefined || info.usbProductId !== undefined) return "usb";
    return "bluetooth";
  }

  function formatUsbError(error) {
    const androidCh340 = window.OneMakerCH340?.isAndroid && window.OneMakerCH340?.supported;
    if (!androidCh340) return `USB/Bluetooth 연결 실패: ${error.message}`;
    if (error.name === "SecurityError") return "CH340 USB 권한이 거부되었습니다. Android USB 창을 닫고 앱에서 다시 연결하세요.";
    if (error.name === "NetworkError") return "CH340를 열지 못했습니다. 다른 USB 앱을 완전히 종료하고 케이블을 다시 연결하세요.";
    if (error.name === "NotSupportedError") return `지원하지 않는 CH340 구성입니다: ${error.message}`;
    return `CH340 USB 연결 실패: ${error.message}`;
  }

  async function disconnectSerial() {
    if (serialDisconnecting) return;
    serialDisconnecting = true;
    runCancelled = true;
    serialSession++;
    serialWriteQueue = Promise.resolve();
    runtimeReady = false;
    runtimeVersion = "";
    serialTransport = "unknown";
    const reader = serialReader;
    const writer = serialWriter;
    const port = serialPort;
    serialReader = null;
    serialWriter = null;
    serialPort = null;
    closeSerialState();
    for (const waiter of valueWaiters.values()) waiter.reject(new Error("USB 연결이 끊어졌습니다."));
    valueWaiters.clear();
    while (lineWaiters.length) {
      const waiter = lineWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(new Error("USB 연결이 끊어졌습니다."));
    }
    try {
      const cancelPromise = reader?.cancel().catch(() => {});
      try { writer?.releaseLock(); } catch (_) {}
      if (isCh340Port(port) && port) {
        await Promise.race([
          Promise.allSettled([cancelPromise, port.close()]),
          sleep(1500)
        ]);
      } else {
        if (cancelPromise) await Promise.race([cancelPromise, sleep(1000)]);
        try { reader?.releaseLock(); } catch (_) {}
        if (port) await Promise.race([port.close().catch(() => {}), sleep(1500)]);
      }
    } finally {
      serialDisconnecting = false;
    }
  }

  function closeSerialState() {
    if (speechShouldRestart || speechListening) stopSpeechRecognition("USB 연결이 끊어져 AI 음성인식을 중지했습니다.");
    aiSessionReady = false;
    speechPendingCommands = 0;
    speechExecutionQueue = Promise.resolve();
    serialConnected = false;
    runtimeReady = false;
    runtimeVersion = "";
    serialTransport = "unknown";
    serialBuffer = "";
    rawSerial = false;
    setConnected(false);
  }

  function setConnected(connected) {
    const transportLabel = serialTransport === "bluetooth" ? "Bluetooth COM" : "USB";
    $("#connectionStatus").textContent = connected
      ? (rawSerial ? `${transportLabel} · 일반 시리얼` : runtimeReady ? `${transportLabel} · 런타임 ${runtimeVersion || ""}` : "연결 확인 중")
      : "연결 안 됨";
    $("#connectionStatus").className = `status ${connected ? "connected" : "disconnected"}`;
    updateSerialControls();
    $("#connectBtn").classList.toggle("primary", connected);
    $("#connectBtn .dot").classList.toggle("on", connected);
    $("#connectBtn").lastChild.textContent = connected
      ? " 연결 끊기"
      : (window.OneMakerCH340?.isAndroid && window.OneMakerCH340?.supported ? "② CH340 USB 연결" : "② USB/Bluetooth 연결");
  }

  async function readSerialLoop() {
    const decoder = new TextDecoder();
    const session = serialSession;
    try {
      while (serialPort?.readable && serialConnected && serialSession === session) {
        const reader = serialPort.readable.getReader();
        serialReader = reader;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done || serialSession !== session) return;
            serialBuffer += decoder.decode(value, { stream: true });
            consumeSerialLines();
          }
        } finally {
          try { reader.releaseLock(); } catch (_) {}
          if (serialReader === reader) serialReader = null;
        }
      }
    } catch (error) {
      if (serialConnected && serialSession === session) appendSerial(`[USB 오류] ${error.message}`);
    } finally {
      if (serialConnected && serialSession === session) await disconnectSerial();
    }
  }

  function consumeSerialLines() {
    // A disconnected/noisy board must not grow one unbounded string forever.
    if (serialBuffer.length > 16384) serialBuffer = serialBuffer.slice(-8192);
    let lines = serialBuffer.split(/\r?\n/);
    serialBuffer = lines.pop() || "";
    if (lines.length > 300) {
      const protocol = lines.filter(line => /^(READY|V,|T,|PROGRAM_|SAVED,|OK$|ERR$)/.test(line));
      lines = [...protocol, ...lines.slice(-200)];
    }
    for (const line of lines) {
      if (!line) continue;
      appendSerial(line);
      measurements?.accept(line);
      if (rawSerial) continue;
      for (let index = lineWaiters.length - 1; index >= 0; index--) {
        const waiter = lineWaiters[index];
        if (!waiter.predicate(line)) continue;
        lineWaiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(line);
      }
      const parts = line.split(",");
      if (parts[0] === "READY") {
        runtimeReady = true;
        runtimeVersion = parts[2] || "";
        if (serialTransport === "unknown") serialTransport = "usb";
        setConnected(true);
        while (runtimeReadyWaiters.length) runtimeReadyWaiters.shift().resolve(line);
      } else if ((parts[0] === "V" || parts[0] === "T") && parts[1]) {
        const waiter = valueWaiters.get(parts[1]);
        if (!waiter) continue;
        clearTimeout(waiter.timer);
        valueWaiters.delete(parts[1]);
        waiter.resolve(parts[0] === "T" ? decodeHex(parts.slice(2).join("")) : Number(parts.slice(2).join(",")));
      }
    }
  }

  function waitForRuntimeReady(timeout = 2500) {
    if (runtimeReady) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      runtimeReadyWaiters.push(waiter);
      setTimeout(() => {
        const index = runtimeReadyWaiters.indexOf(waiter);
        if (index >= 0) runtimeReadyWaiters.splice(index, 1);
        reject(new Error("OneMaker 런타임 응답이 없습니다. 먼저 런타임을 설치하세요."));
      }, timeout);
    });
  }

  async function sendLine(line, raw = false) {
    if (!serialWriter || !serialConnected) throw new Error("먼저 USB를 연결하세요.");
    const writer = serialWriter;
    const session = serialSession;
    const transportLine = !raw && serialTransport === "bluetooth" ? `\x1e${line}` : line;
    const bytes = new TextEncoder().encode(`${transportLine}\n`);
    const task = serialWriteQueue.catch(() => {}).then(async () => {
      if (!serialConnected || serialWriter !== writer || serialSession !== session) throw new Error("USB 연결이 끊어졌습니다.");
      await withTimeout(writer.write(bytes), SERIAL_WRITE_TIMEOUT_MS, "USB 쓰기 응답 시간이 초과되었습니다.");
    });
    serialWriteQueue = task.catch(() => {});
    try {
      await task;
    } catch (error) {
      if (error.code === "TIMEOUT" && serialConnected && serialSession === session) {
        disconnectSerial().catch(() => {});
        throw new Error("USB 응답이 지연되어 연결을 안전하게 해제했습니다. 다시 연결하세요.");
      }
      throw error;
    }
  }

  async function ensureRuntime() {
    if (!serialConnected || !serialWriter) throw new Error("먼저 USB를 연결하세요.");
    if (rawSerial) throw new Error("블록 기능을 사용하려면 OneMaker 블록 런타임 모드로 다시 연결하세요.");
    if (!runtimeReady) {
      const readyPromise = waitForRuntimeReady(1800);
      await sendLine("PING");
      await readyPromise;
    }
  }

  async function sendAction(operation, ...args) {
    try {
      await ensureRuntime();
      await sendLine(["C", operation, ...args].join(","));
    } catch (error) {
      toast(error.message);
      throw error;
    }
  }

  async function testMp3Playback() {
    const rx = $("#mp3RxPin").value;
    const tx = $("#mp3TxPin").value;
    if (rx === tx) return toast("MP3 RX와 TX는 서로 다른 핀을 선택하세요.");
    try {
      await ensureRuntime();
      if (runtimeVersion !== expectedRuntimeVersion()) {
        throw new Error(`MP3 안정화가 포함된 런타임 ${expectedRuntimeVersion()}을 먼저 설치하세요.`);
      }
      const ready = waitForSerialLine(line => line === "MP3_READY", 6500);
      await sendLine(["C", "MP3BEGIN", rx, tx, clamp($("#mp3Volume").value, 0, 30)].join(","));
      await ready;
      await sendAction("MP3PLAY", clamp($("#mp3Track").value, 1, 2999));
      $("#mp3TestResult").textContent = "재생 명령을 보냈습니다. 소리가 없으면 배선·5V 전원·microSD·파일을 확인하세요.";
      toast("DFPlayer 초기화 후 재생 명령을 보냈습니다.");
    } catch (error) {
      $("#mp3TestResult").textContent = error.message;
      toast(error.message);
    }
  }

  async function requestValue(operation, ...args) {
    await ensureRuntime();
    const id = String(requestSequence++);
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        valueWaiters.delete(id);
        reject(new Error(`${operation} 센서 응답 시간이 초과되었습니다.`));
      }, 3000);
      valueWaiters.set(id, { resolve, reject, timer });
    });
    await sendLine(["Q", id, operation, ...args].join(","));
    return result;
  }

  function encodeHex(value) {
    return [...new TextEncoder().encode(String(value))]
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  function decodeHex(value) {
    const bytes = [];
    for (let index = 0; index + 1 < value.length; index += 2) bytes.push(parseInt(value.slice(index, index + 2), 16));
    return new TextDecoder().decode(new Uint8Array(bytes));
  }

  function normalizeSpeechText(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("ko-KR")
      .replace(/(?:첫째|첫|하나|한|일|1)\s*(?:번째\s*)?(?:단계|단)/g, "1단")
      .replace(/(?:둘째|둘|두|이|2)\s*(?:번째\s*)?(?:단계|단)/g, "2단")
      .replace(/(?:셋째|셋|세|삼|3)\s*(?:번째\s*)?(?:단계|단)/g, "3단")
      .replace(/켜\s*주세요|켜\s*줘요/g, "켜줘")
      .replace(/꺼\s*주세요|꺼\s*줘요/g, "꺼줘")
      .replace(/[\s.,!?~·'\"“”‘’]/g, "");
  }

  function speechPronunciationText(value) {
    return String(value || "")
      .replace(/1\s*단/g, "일 단")
      .replace(/2\s*단/g, "이 단")
      .replace(/3\s*단/g, "삼 단");
  }

  function koreanNumberValue(value) {
    const digits = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
    const units = { 십: 10, 백: 100, 천: 1000 };
    let total = 0;
    let digit = 0;
    let found = false;
    for (const character of String(value || "")) {
      if (Object.hasOwn(digits, character)) {
        digit = digits[character];
        found = true;
      } else if (units[character]) {
        total += (digit || 1) * units[character];
        digit = 0;
        found = true;
      } else if (found) {
        break;
      }
    }
    return found ? total + digit : 0;
  }

  function extractSpeechNumber(value) {
    const numeric = String(value || "").match(/-?\d+(?:\.\d+)?/);
    if (numeric) return Number(numeric[0]);
    const korean = String(value || "").match(/[영공일이삼사오육칠팔구십백천]+/);
    return korean ? koreanNumberValue(korean[0]) : 0;
  }

  function appendSpeechChat(role, value) {
    const log = $("#speechChatLog");
    const text = String(value ?? "").trim();
    if (!log || !text) return;
    log.querySelector(".speech-chat-empty")?.remove();
    const row = document.createElement("div");
    row.className = `speech-chat-message ${role}`;
    const label = document.createElement("small");
    label.textContent = { user: "나", assistant: "AI", system: "알림" }[role] || "알림";
    const bubble = document.createElement("p");
    bubble.textContent = text;
    const time = document.createElement("time");
    time.textContent = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
    row.append(label, bubble, time);
    log.append(row);
    while (log.children.length > 80) log.firstElementChild?.remove();
    log.scrollTop = log.scrollHeight;
  }

  function clearSpeechChat() {
    const log = $("#speechChatLog");
    if (!log) return;
    const empty = document.createElement("p");
    empty.className = "speech-chat-empty";
    empty.textContent = "음성 또는 채팅 명령과 AI의 답변이 여기에 표시됩니다.";
    log.replaceChildren(empty);
  }

  function setSpeechUi(message) {
    const button = $("#aiRunBtn");
    button.classList.toggle("listening", speechListening || speechShouldRestart);
    button.textContent = speechListening ? "🎤 AI 듣는 중…" : "④ AI 음성 실행";
    $("#aiSpeechStatus").textContent = message;
  }

  function stopSpeechRecognition(message = "AI 음성인식이 중지되었습니다.") {
    speechShouldRestart = false;
    speechPausedForTts = false;
    speechListening = false;
    speechCommandActiveUntil = 0;
    speechActiveWakeBlock = null;
    clearTimeout(speechRestartTimer);
    clearTimeout(speechInterimTimer);
    clearTimeout(speechCommandTimer);
    speechRestartTimer = null;
    speechInterimTimer = null;
    speechCommandTimer = null;
    try { speechRecognition?.abort(); } catch (_) {}
    window.speechSynthesis?.cancel();
    setSpeechUi(message);
  }

  function scheduleSpeechRestart() {
    if (!speechShouldRestart || speechPausedForTts || runCancelled) return;
    clearTimeout(speechRestartTimer);
    speechRestartTimer = setTimeout(() => {
      try { speechRecognition?.start(); } catch (_) {}
    }, 80);
  }

  function wakeWordBlocks() {
    return workspace.getTopBlocks(true).filter(block => block.type === "speech_wake_word");
  }

  function primaryWakeWord() {
    return String(wakeWordBlocks()[0]?.getFieldValue("WAKE") || "친구야").trim() || "친구야";
  }

  function speechCommandIsActive() {
    return speechCommandActiveUntil > Date.now();
  }

  function showWakeWordWaiting() {
    if (!speechShouldRestart || runCancelled) return;
    setSpeechUi(`호출어 “${primaryWakeWord()}”를 기다리는 중입니다.`);
  }

  function closeSpeechCommandWindow(message) {
    speechCommandActiveUntil = 0;
    speechActiveWakeBlock = null;
    clearTimeout(speechCommandTimer);
    speechCommandTimer = null;
    if (speechShouldRestart && !runCancelled) setSpeechUi(message || `명령 대기 시간이 끝났습니다. 다시 “${primaryWakeWord()}”라고 말하세요.`);
  }

  function openSpeechCommandWindow(block) {
    const timeout = Math.max(3, Math.min(30, Number(block.getFieldValue("TIMEOUT")) || 8));
    speechCommandActiveUntil = Date.now() + timeout * 1000;
    speechActiveWakeBlock = block;
    clearTimeout(speechCommandTimer);
    speechCommandTimer = setTimeout(() => closeSpeechCommandWindow(), timeout * 1000);
    setSpeechUi(`호출어 감지 · ${timeout}초 동안 명령을 기다립니다.`);
  }

  function enqueueSpeechChain(block, after) {
    if (speechPendingCommands >= MAX_SPEECH_COMMAND_QUEUE) {
      appendSpeechChat("system", "이전 명령을 처리 중입니다. 잠시 후 다시 시도하세요.");
      return;
    }
    const commandText = lastSpeechText;
    const commandNumber = lastSpeechNumber;
    speechPendingCommands++;
    speechExecutionQueue = speechExecutionQueue
      .then(async () => {
        lastSpeechText = commandText;
        lastSpeechNumber = commandNumber;
        speechCommandExecuting = true;
        try {
          await executeChain(block?.getNextBlock());
        } finally {
          speechCommandExecuting = false;
        }
      })
      .then(() => after?.())
      .catch(error => {
        console.error(error);
        toast(error.message);
      })
      .finally(() => { speechPendingCommands = Math.max(0, speechPendingCommands - 1); });
  }

  async function executeAiStartBlocks() {
    const starts = workspace.getTopBlocks(true).filter(block => block.type === "arduino_start");
    for (const start of starts) {
      let block = start.getNextBlock();
      while (block && !runCancelled) {
        if (block.type === "control_forever") break;
        await executeStatement(block);
        await yieldToBrowser();
        block = block.getNextBlock();
      }
    }
    if (starts.length) {
      appendSerial("[AI 준비] 시작하면 블록 실행 완료");
      appendSpeechChat("system", "보드 초기화 완료 · 음성 또는 채팅 명령을 시작합니다");
    }
  }

  function aiProjectError() {
    if (!wakeWordBlocks().length) return "인공지능 탭에서 ‘호출어 친구야 감지하면’ 블록을 추가하세요.";
    const hasCommandBlock = workspace.getTopBlocks(true).some(block => block.type === "speech_when_heard");
    const hasWakeChain = wakeWordBlocks().some(block => block.getNextBlock());
    if (!hasCommandBlock && !hasWakeChain) return "호출어 블록 아래에 명령 조건을 연결하거나 ‘호출 후 음성에서 … 들리면’ 블록을 추가하세요.";
    return "";
  }

  async function prepareAiSession() {
    if (!serialConnected) throw new Error("먼저 ② USB 연결을 눌러 보드와 연결하세요.");
    const projectError = aiProjectError();
    if (projectError) throw new Error(projectError);
    await ensureRuntime();
    if (!aiSessionReady) {
      runCancelled = false;
      await executeAiStartBlocks();
      aiSessionReady = true;
    }
  }

  function finishAiCommand(source) {
    if (source === "chat" && !speechShouldRestart) {
      setSpeechUi(`AI 채팅 명령 준비됨 · “${primaryWakeWord()}” 없이 바로 입력할 수 있습니다.`);
      return;
    }
    showWakeWordWaiting();
  }

  async function sendSpeechChatCommand() {
    const input = $("#speechChatInput");
    const value = input.value.trim();
    if (!value) return;
    try {
      await prepareAiSession();
      const heard = normalizeSpeechText(value);
      const includesWakeWord = wakeWordBlocks().some(block => heard.includes(normalizeSpeechText(block.getFieldValue("WAKE"))));
      if (!includesWakeWord && !speechCommandIsActive()) {
        openSpeechCommandWindow(wakeWordBlocks()[0]);
        appendSpeechChat("system", `채팅 명령 · 호출어 “${primaryWakeWord()}” 자동 적용`);
      }
      input.value = "";
      handleSpeechResult(value, "chat");
    } catch (error) {
      toast(error.message);
      setSpeechUi(error.message);
    }
  }

  function handleSpeechResult(transcript, source = "voice") {
    const receivedText = String(transcript || "").trim();
    const receivedKey = normalizeSpeechText(receivedText);
    if (!receivedKey) return;
    if (source === "voice" && receivedKey === lastHandledSpeechKey && Date.now() - lastHandledSpeechAt < 1200) return;
    lastHandledSpeechKey = receivedKey;
    lastHandledSpeechAt = Date.now();
    lastSpeechText = receivedText;
    if (!lastSpeechText) return;
    lastSpeechNumber = extractSpeechNumber(lastSpeechText);
    appendSerial(`[AI ${source === "chat" ? "채팅" : "음성"}] ${lastSpeechText}`);
    appendSpeechChat("user", lastSpeechText);
    const heard = normalizeSpeechText(lastSpeechText);
    const wakeMatches = wakeWordBlocks()
      .map(block => ({ block, word: normalizeSpeechText(block.getFieldValue("WAKE")) }))
      .filter(item => item.word && heard.includes(item.word))
      .sort((left, right) => right.word.length - left.word.length);

    let commandText = heard;
    if (wakeMatches.length) {
      const wake = wakeMatches[0];
      openSpeechCommandWindow(wake.block);
      appendSerial(`[AI 호출어] ${wake.block.getFieldValue("WAKE")}`);
      appendSpeechChat("system", `호출어 감지 · ${wake.block.getFieldValue("TIMEOUT") || 8}초 동안 명령 대기`);
      commandText = heard.replace(wake.word, "");
      if (!commandText) return;
      const wakeText = String(wake.block.getFieldValue("WAKE") || "").trim();
      const spokenCommand = lastSpeechText.replace(wakeText, "").trim();
      if (spokenCommand) {
        lastSpeechText = spokenCommand;
        lastSpeechNumber = extractSpeechNumber(lastSpeechText);
      }
    }

    if (!speechCommandIsActive()) {
      showWakeWordWaiting();
      return;
    }

    const matches = workspace.getTopBlocks(true).filter(block => {
      if (block.type !== "speech_when_heard") return false;
      const command = normalizeSpeechText(block.getFieldValue("COMMAND"));
      return command && commandText.includes(command);
    }).sort((left, right) =>
      normalizeSpeechText(right.getFieldValue("COMMAND")).length
      - normalizeSpeechText(left.getFieldValue("COMMAND")).length
    );
    if (!matches.length) {
      const wakeBlock = speechActiveWakeBlock;
      if (wakeBlock?.getNextBlock()) {
        appendSerial(`[AI 명령 조건] ${lastSpeechText}`);
        appendSpeechChat("system", `명령 조건 확인 · ${lastSpeechText}`);
        closeSpeechCommandWindow("명령을 실행 중입니다.");
        enqueueSpeechChain(wakeBlock, () => finishAiCommand(source));
        return;
      }
      const seconds = Math.max(1, Math.ceil((speechCommandActiveUntil - Date.now()) / 1000));
      setSpeechUi(`명령을 이해하지 못했습니다. ${seconds}초 안에 다시 말하세요.`);
      appendSpeechChat("system", `명령을 이해하지 못했습니다. ${seconds}초 안에 다시 말하세요.`);
      return;
    }
    const command = matches[0];
    appendSerial(`[AI 명령] ${command.getFieldValue("COMMAND")}`);
    appendSpeechChat("system", `명령 실행 · ${command.getFieldValue("COMMAND")}`);
    closeSpeechCommandWindow("명령을 실행 중입니다.");
    enqueueSpeechChain(command, () => finishAiCommand(source));
  }

  async function toggleSpeechRecognition() {
    if (speechShouldRestart || speechListening) {
      stopSpeechRecognition();
      return;
    }
    if (!serialConnected) return toast("먼저 ② USB 연결을 눌러 보드와 연결하세요.");
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return toast("음성인식은 지원되지 않습니다. AI 채팅 탭에서 명령을 입력하세요.");
    const projectError = aiProjectError();
    if (projectError) return toast(projectError);
    try {
      await prepareAiSession();
      if (!speechRecognition) {
        speechRecognition = new Recognition();
        speechRecognition.lang = "ko-KR";
        speechRecognition.continuous = true;
        speechRecognition.interimResults = true;
        speechRecognition.maxAlternatives = 3;
        speechRecognition.onstart = () => {
          speechListening = true;
          if (speechCommandIsActive()) {
            const seconds = Math.max(1, Math.ceil((speechCommandActiveUntil - Date.now()) / 1000));
            setSpeechUi(`호출어 감지됨 · ${seconds}초 동안 명령을 기다립니다.`);
          } else {
            showWakeWordWaiting();
          }
        };
        speechRecognition.onresult = event => {
          for (let index = event.resultIndex; index < event.results.length; index++) {
            const result = event.results[index];
            const alternatives = Array.from(result).map(item => item.transcript).filter(Boolean);
            const transcript = alternatives.sort((left, right) => {
              const score = value => {
                const normalized = normalizeSpeechText(value);
                let points = /[123]단/.test(normalized) ? 50 : 0;
                for (const block of workspace.getAllBlocks(false)) {
                  if (block.type !== "text") continue;
                  const expected = normalizeSpeechText(block.getFieldValue("TEXT"));
                  if (expected && (normalized.includes(expected) || expected.includes(normalized))) points += expected.length;
                }
                return points;
              };
              return score(right) - score(left);
            })[0] || "";
            clearTimeout(speechInterimTimer);
            if (result.isFinal) {
              handleSpeechResult(transcript);
            } else {
              const normalized = normalizeSpeechText(transcript);
              const hasWakeWord = wakeWordBlocks().some(block => normalized.includes(normalizeSpeechText(block.getFieldValue("WAKE"))));
              const looksComplete = /[123]단/.test(normalized) && /(켜|꺼|동작|정지|속도)/.test(normalized);
              if (hasWakeWord || (speechCommandIsActive() && looksComplete)) {
                speechInterimTimer = setTimeout(() => handleSpeechResult(transcript), hasWakeWord ? 100 : 220);
              }
            }
          }
        };
        speechRecognition.onerror = event => {
          if (["not-allowed", "service-not-allowed"].includes(event.error)) {
            stopSpeechRecognition("마이크 권한이 필요합니다. 주소창의 마이크 권한을 허용하세요.");
            toast("마이크 권한을 허용한 뒤 다시 실행하세요.");
          } else if (!['no-speech', 'aborted'].includes(event.error)) {
            setSpeechUi(`음성인식 오류: ${event.error}`);
          }
        };
        speechRecognition.onend = () => {
          speechListening = false;
          if (speechShouldRestart && !speechPausedForTts && !runCancelled) scheduleSpeechRestart();
          else if (!speechPausedForTts) setSpeechUi("AI 음성인식이 중지되었습니다.");
        };
      }
      speechShouldRestart = true;
      activateTab("chat");
      appendSpeechChat("system", `AI 음성인식 시작 · 호출어 “${primaryWakeWord()}” 대기`);
      speechRecognition.start();
    } catch (error) {
      speechShouldRestart = false;
      setSpeechUi(error.message);
      toast(error.message);
    }
  }

  function speakSpeech(value) {
    if (!("speechSynthesis" in window)) return Promise.resolve();
    return new Promise(resolve => {
      const spokenText = String(value ?? "");
      appendSpeechChat("assistant", spokenText);
      const utterance = new SpeechSynthesisUtterance(speechPronunciationText(spokenText));
      utterance.lang = "ko-KR";
      utterance.rate = 1.18;
      let completed = false;
      const resume = () => {
        if (completed) return;
        completed = true;
        clearTimeout(speechTimeout);
        speechPausedForTts = false;
        if (speechShouldRestart && !runCancelled) scheduleSpeechRestart();
        resolve();
      };
      const speechTimeout = setTimeout(() => {
        window.speechSynthesis.cancel();
        resume();
      }, Math.min(12000, Math.max(3000, spokenText.length * 180)));
      utterance.onend = resume;
      utterance.onerror = resume;
      speechPausedForTts = true;
      try { speechRecognition?.stop(); } catch (_) {}
      window.speechSynthesis.cancel();
      window.speechSynthesis.resume();
      window.speechSynthesis.speak(utterance);
    });
  }

  function appendSerial(text) {
    const now = new Date().toLocaleTimeString("ko-KR", { hour12: false });
    serialLogLines.push(`[${now}] ${text}`);
    if (serialLogLines.length > MAX_SERIAL_LINES) {
      serialLogLines.splice(0, serialLogLines.length - MAX_SERIAL_LINES);
    }
    serialDirty = true;
    // Rendering hundreds of lines while another tab is visible wastes the main thread.
    if (activeSideTab !== "serial" || document.hidden || serialFlushTimer) return;
    serialFlushTimer = setTimeout(flushSerialOutput, SERIAL_FLUSH_DELAY_MS);
  }

  function flushSerialOutput() {
    if (serialFlushTimer) clearTimeout(serialFlushTimer);
    serialFlushTimer = null;
    if (activeSideTab !== "serial" || document.hidden) return;
    const output = $("#serialOutput");
    output.textContent = serialLogLines.length ? `${serialLogLines.join("\n")}\n` : "";
    output.scrollTop = output.scrollHeight;
    serialDirty = false;
  }

  function clearSerialOutput() {
    serialLogLines.length = 0;
    if (serialFlushTimer) {
      clearTimeout(serialFlushTimer);
      serialFlushTimer = null;
    }
    $("#serialOutput").textContent = "";
  }

  async function sendSerialText() {
    const input = $("#serialInput");
    const value = input.value.trim();
    if (!value) return;
    try {
      await sendLine(value, rawSerial);
      appendSerial(`[보냄] ${value}`);
      input.value = "";
    } catch (error) {
      toast(error.message);
    }
  }

  function showTestResult(value) {
    $("#testResult").textContent = `측정값: ${value}`;
  }

  function variableKey(block) {
    return block.getField("VAR")?.getVariable()?.getId()
      || block.getFieldValue("VAR")
      || "variable";
  }

  function inputBlock(block, name) {
    return block?.getInputTargetBlock(name) || null;
  }

  async function evaluate(block, functionDepth = 0) {
    if (!block) return 0;
    if (runCancelled) throw new Error("실행이 중지되었습니다.");
    switch (block.type) {
      case "math_number": return Number(block.getFieldValue("NUM")) || 0;
      case "text": return String(block.getFieldValue("TEXT") || "");
      case "logic_boolean": return block.getFieldValue("BOOL") === "TRUE";
      case "variables_get": return liveVariables.get(variableKey(block)) ?? 0;
      case "operator_integer": {
        const value = Number(await evaluate(inputBlock(block, "VALUE"), functionDepth));
        return Number.isFinite(value) ? Math.trunc(value) : 0;
      }
      case "operator_random": {
        const from = Math.trunc(Number(await evaluate(inputBlock(block, "FROM"), functionDepth))) || 0;
        const to = Math.trunc(Number(await evaluate(inputBlock(block, "TO"), functionDepth))) || 0;
        const low = Math.min(from, to), high = Math.max(from, to);
        return Math.min(high, low + Math.floor(Math.random() * (high - low + 1)));
      }
      case "operator_join":
        return String(await evaluate(inputBlock(block, "A"), functionDepth)) + String(await evaluate(inputBlock(block, "B"), functionDepth));
      case "operator_map": {
        const values = [];
        for (const name of ["VALUE", "IN_MIN", "IN_MAX", "OUT_MIN", "OUT_MAX"]) values.push(Number(await evaluate(inputBlock(block, name), functionDepth)));
        const [value, inMin, inMax, outMin, outMax] = values;
        return inMin === inMax ? outMin : (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
      }
      case "math_arithmetic": {
        const left = Number(await evaluate(inputBlock(block, "A"), functionDepth));
        const right = Number(await evaluate(inputBlock(block, "B"), functionDepth));
        switch (block.getFieldValue("OP")) {
          case "ADD": return left + right;
          case "MINUS": return left - right;
          case "MULTIPLY": return left * right;
          case "DIVIDE": return right === 0 ? 0 : left / right;
          case "POWER": return Math.pow(left, right);
          default: return 0;
        }
      }
      case "logic_compare": {
        const left = await evaluate(inputBlock(block, "A"), functionDepth);
        const right = await evaluate(inputBlock(block, "B"), functionDepth);
        const comparesSpeech = [inputBlock(block, "A")?.type, inputBlock(block, "B")?.type].includes("speech_result");
        const leftSpeech = normalizeSpeechText(left);
        const rightSpeech = normalizeSpeechText(right);
        const equal = comparesSpeech
          ? leftSpeech === rightSpeech || leftSpeech.includes(rightSpeech) || rightSpeech.includes(leftSpeech)
          : left == right;
        switch (block.getFieldValue("OP")) {
          case "EQ": return equal;
          case "NEQ": return !equal;
          case "LT": return Number(left) < Number(right);
          case "LTE": return Number(left) <= Number(right);
          case "GT": return Number(left) > Number(right);
          case "GTE": return Number(left) >= Number(right);
          default: return false;
        }
      }
      case "logic_operation": {
        const left = Boolean(await evaluate(inputBlock(block, "A"), functionDepth));
        if (block.getFieldValue("OP") === "AND") return left && Boolean(await evaluate(inputBlock(block, "B"), functionDepth));
        return left || Boolean(await evaluate(inputBlock(block, "B"), functionDepth));
      }
      case "logic_negate": return !Boolean(await evaluate(inputBlock(block, "BOOL"), functionDepth));
      case "text_join": {
        let result = "";
        for (let index = 0; block.getInput(`ADD${index}`); index++) {
          result += String(await evaluate(inputBlock(block, `ADD${index}`), functionDepth));
        }
        return result;
      }
      case "sensor_analog":
      case "sensor_light":
      case "sensor_soil": return requestValue("AR", block.getFieldValue("PIN"));
      case "pin_digital_read": return requestValue("DR", block.getFieldValue("PIN"));
      case "pin_analog_read": return requestValue("AR", block.getFieldValue("PIN"));
      case "sensor_button":
      case "sensor_push_button":
      case "sensor_tact_button": return Boolean(await requestValue("BUTTON", block.getFieldValue("PIN")));
      case "ttp229_key":
        if (block.getFieldValue("SCL") === block.getFieldValue("SDO")) throw new Error("TTP229의 SCL과 SDO는 서로 다른 핀을 선택하세요.");
        return requestValue("TTP229", block.getFieldValue("SCL"), block.getFieldValue("SDO"));
      case "piano_frequency": {
        const key = Math.trunc(Number(await evaluate(inputBlock(block, "KEY"), functionDepth)));
        return key >= 1 && key <= 16 ? PIANO_NOTES[key - 1] * (block.getFieldValue("HIGH") === "1" ? 4 : 1) : 0;
      }
      case "sensor_ultrasonic": return requestValue("SONAR", block.getFieldValue("TRIG"), block.getFieldValue("ECHO"));
      case "sensor_dht":
      case "sensor_dht_simple": return requestValue("DHT", block.getFieldValue("PIN"), dhtSensorType(block), block.getFieldValue("FIELD") === "humidity" ? 1 : 0);
      case "sensor_dust": return requestValue("DUST", block.getFieldValue("LED_PIN"), block.getFieldValue("ANALOG_PIN"));
      case "husky_seen":
        return Boolean(await requestValue("HUSKY", clamp(await evaluate(inputBlock(block, "ID"), functionDepth), 0, 32767), 0));
      case "husky_value": {
        const fields = { x: 1, y: 2, width: 3, height: 4 };
        return requestValue("HUSKY", clamp(await evaluate(inputBlock(block, "ID"), functionDepth), 0, 32767), fields[block.getFieldValue("FIELD")] || 1);
      }
      case "bt_available": return Boolean(await requestValue("BTAVAIL"));
      case "bt_read":
        return readBluetoothValue();
      case "bt_received_item": {
        const value = await readBluetoothValue(true);
        const count = clamp(await evaluate(inputBlock(block, "COUNT"), functionDepth), 1, 64);
        const index = clamp(await evaluate(inputBlock(block, "INDEX"), functionDepth), 1, count);
        return value.slice(0, count).charAt(index - 1);
      }
      case "bt_value_equals":
        return (await readBluetoothValue(true)) === String(await evaluate(inputBlock(block, "VALUE"), functionDepth));
      case "speech_result": return lastSpeechText;
      case "speech_number": return lastSpeechNumber;
      case "my_function_call_value": {
        if (functionDepth > 12) throw new Error("내 블록 호출이 너무 깊습니다.");
        const definition = workspace.getAllBlocks(false).find(candidate =>
          candidate.type === "my_function_def_value" &&
          candidate.getFieldValue("NAME") === block.getFieldValue("NAME")
        );
        if (!definition) return 0;
        await executeChain(definition.getInputTargetBlock("DO"), functionDepth + 1);
        return evaluate(definition.getInputTargetBlock("RETURN"), functionDepth + 1);
      }
      default: return 0;
    }
  }

  async function readBluetoothValue(reuseRecent = false) {
    const now = Date.now();
    if (reuseRecent && lastBluetoothValue && now - lastBluetoothValueAt <= BLUETOOTH_VALUE_CACHE_MS) {
      return lastBluetoothValue;
    }
    const value = String(await requestValue("BTREAD"));
    if (value) {
      lastBluetoothValue = value;
      lastBluetoothValueAt = Date.now();
    }
    return value;
  }

  async function executeChain(firstBlock, functionDepth = 0) {
    let block = firstBlock;
    while (block && !runCancelled) {
      await executeStatement(block, functionDepth);
      await yieldToBrowser();
      block = block.getNextBlock();
    }
  }

  async function executeStatement(block, functionDepth = 0) {
    switch (block.type) {
      case "control_stop":
        runCancelled = true;
        aiSessionReady = false;
        stopSpeechRecognition("실행 멈추기 블록에서 코딩을 마쳤습니다.");
        toast("실행 멈추기 · 다시 실행하면 처음부터 시작합니다.");
        return;
      case "control_wait":
        await executionSleep(Math.max(0, Number(await evaluate(inputBlock(block, "SECONDS"), functionDepth))) * 1000);
        return;
      case "control_forever":
        if (speechCommandExecuting) {
          await executeChain(block.getInputTargetBlock("DO"), functionDepth);
          return;
        }
        while (!runCancelled) {
          await executeChain(block.getInputTargetBlock("DO"), functionDepth);
          await sleep(LIVE_LOOP_DELAY_MS);
        }
        return;
      case "controls_repeat_ext": {
        const times = clamp(await evaluate(inputBlock(block, "TIMES"), functionDepth), 0, 10000);
        for (let index = 0; index < times && !runCancelled; index++) {
          await executeChain(block.getInputTargetBlock("DO"), functionDepth);
          await yieldToBrowser();
        }
        return;
      }
      case "controls_if": {
        let branchTaken = false;
        for (let index = 0; block.getInput(`IF${index}`); index++) {
          if (Boolean(await evaluate(block.getInputTargetBlock(`IF${index}`), functionDepth))) {
            await executeChain(block.getInputTargetBlock(`DO${index}`), functionDepth);
            branchTaken = true;
            break;
          }
        }
        if (!branchTaken && block.getInput("ELSE")) await executeChain(block.getInputTargetBlock("ELSE"), functionDepth);
        return;
      }
      case "variables_set":
        liveVariables.set(variableKey(block), await evaluate(inputBlock(block, "VALUE"), functionDepth));
        return;
      case "math_change": {
        const key = variableKey(block);
        const current = Number(liveVariables.get(key) || 0);
        liveVariables.set(key, current + Number(await evaluate(inputBlock(block, "DELTA"), functionDepth)));
        return;
      }
      case "pin_digital_write":
      case "dc_motor_digital":
        return sendAction("DW", block.getFieldValue("PIN"), block.getFieldValue("STATE"));
      case "pin_pwm_write":
      case "dc_motor_pwm":
        return sendAction("PW", block.getFieldValue("PIN"), clamp(await evaluate(inputBlock(block, "VALUE"), functionDepth), 0, 255));
      case "led_digital":
        return sendAction("DW", block.getFieldValue("PIN"), block.getFieldValue("STATE"));
      case "led_pwm":
        return sendAction("PW", block.getFieldValue("PIN"), clamp(await evaluate(inputBlock(block, "VALUE"), functionDepth), 0, 255));
      case "motor_set":
        return sendAction("MOTOR", block.getFieldValue("IN1"), block.getFieldValue("IN2"), clamp(await evaluate(inputBlock(block, "SPEED"), functionDepth), -255, 255));
      case "motor_stop":
        return sendAction("MOTOR", block.getFieldValue("IN1"), block.getFieldValue("IN2"), 0);
      case "stepper_28byj_rotate": {
        const rpm = Math.round(clamp(block.getFieldValue("RPM"), 1, 15));
        const angle = clamp(await evaluate(inputBlock(block, "ANGLE"), functionDepth), 0, 3600);
        const phases = block.getFieldValue("DIRECTION") === "-1" ? [9, 12, 6, 3] : [9, 3, 6, 12];
        const steps = Math.round(angle * 2048 / 360);
        const stepDelay = 29.297 / rpm;
        let previous = 0;
        for (let step = 0; step < steps && !runCancelled; step++) {
          const phase = phases[step & 3];
          for (let bit = 0; bit < 4; bit++) {
            if (step === 0 || ((previous ^ phase) >> bit) & 1) {
              await sendAction("DW", 8 + bit, (phase >> bit) & 1);
            }
          }
          previous = phase;
          await executionSleep(stepDelay);
        }
        return;
      }
      case "stepper_28byj_release":
        for (let pinNumber = 8; pinNumber <= 11; pinNumber++) await sendAction("DW", pinNumber, 0);
        return;
      case "servo_write":
        return sendAction("SERVO", block.getFieldValue("PIN"), clamp(await evaluate(inputBlock(block, "ANGLE"), functionDepth), 0, 180));
      case "servo_write_for": {
        const pin = block.getFieldValue("PIN");
        const from = Math.round(clamp(await evaluate(inputBlock(block, "FROM"), functionDepth), 0, 180));
        const to = Math.round(clamp(await evaluate(inputBlock(block, "TO"), functionDepth), 0, 180));
        const duration = Math.max(0, Number(await evaluate(inputBlock(block, "SECONDS"), functionDepth))) * 1000;
        const steps = Math.abs(to - from);
        const direction = to >= from ? 1 : -1;
        await sendAction("SERVO", pin, from);
        const started = performance.now();
        if (!steps) await executionSleep(duration);
        for (let step = 1; step <= steps && !runCancelled; step++) {
          await executionSleep(Math.max(0, duration * step / steps - (performance.now() - started)));
          if (runCancelled) break;
          await sendAction("SERVO", pin, from + direction * step);
        }
        return;
      }
      case "servo_detach":
        return sendAction("SERVO", block.getFieldValue("PIN"), -1);
      case "buzzer_hold":
        return sendAction("TONEHOLD", block.getFieldValue("PIN"), clamp(Number(await evaluate(inputBlock(block, "FREQ"), functionDepth)), 0, 20000));
      case "buzzer_note":
        await sendAction("TONE", block.getFieldValue("PIN"), Number(block.getFieldValue("NOTE")), Number(block.getFieldValue("SECONDS")) * 1000);
        await executionSleep(Number(block.getFieldValue("SECONDS")) * 1000);
        return;
      case "buzzer_tone":
        return sendAction(
          "TONE",
          block.getFieldValue("PIN"),
          clamp(await evaluate(inputBlock(block, "FREQ"), functionDepth), 20, 20000),
          clamp(Number(await evaluate(inputBlock(block, "SECONDS"), functionDepth)) * 1000, 1, 60000)
        );
      case "buzzer_stop":
        return sendAction("NOTONE", block.getFieldValue("PIN"));
      case "lcd_begin": {
        const [columns, rows] = block.getFieldValue("SIZE").split("x");
        return sendAction("LCDBEGIN", block.getFieldValue("ADDRESS"), columns, rows);
      }
      case "lcd_print":
        return sendAction(
          "LCDPRINT",
          clamp(await evaluate(inputBlock(block, "ROW"), functionDepth), 0, 3),
          clamp(await evaluate(inputBlock(block, "COL"), functionDepth), 0, 19),
          encodeHex(await evaluate(inputBlock(block, "VALUE"), functionDepth))
        );
      case "lcd_clear":
        return sendAction("LCDCLEAR");
      case "oled_begin":
        return sendAction("OLEDBEGIN", block.getFieldValue("ADDRESS"), block.getFieldValue("SIZE") || 1);
      case "oled_print":
        return sendAction(
          "OLEDPRINT",
          clamp(await evaluate(inputBlock(block, "ROW"), functionDepth), 0, 7),
          clamp(await evaluate(inputBlock(block, "COL"), functionDepth), 0, 15),
          encodeHex(await evaluate(inputBlock(block, "VALUE"), functionDepth))
        );
      case "oled_clear":
        return sendAction("OLEDCLEAR");
      case "husky_algorithm":
        return sendAction("HUSKYALG", block.getFieldValue("ALGORITHM"));
      case "neo_strip_begin":
        return sendAction("NEOSTRIPBEGIN", block.getFieldValue("CHANNEL"), block.getFieldValue("PIN"),
          clamp(await evaluate(inputBlock(block, "COUNT"), functionDepth), 1, 60));
      case "neo_strip_set": {
        const values = [];
        for (const key of ["INDEX", "R", "G", "B"]) values.push(clamp(await evaluate(inputBlock(block, key), functionDepth), 0, key === "INDEX" ? 59 : 255));
        return sendAction("NEOSTRIPSET", block.getFieldValue("CHANNEL"), ...values);
      }
      case "neo_strip_clear": return sendAction("NEOSTRIPCLEAR", block.getFieldValue("CHANNEL"));
      case "neo_begin":
        return sendAction("NEOBEGIN", block.getFieldValue("PIN"), clamp(await evaluate(inputBlock(block, "COUNT"), functionDepth), 1, 60));
      case "neo_set":
        return sendAction(
          "NEOSET",
          clamp(await evaluate(inputBlock(block, "INDEX"), functionDepth), 0, 59),
          clamp(await evaluate(inputBlock(block, "R"), functionDepth), 0, 255),
          clamp(await evaluate(inputBlock(block, "G"), functionDepth), 0, 255),
          clamp(await evaluate(inputBlock(block, "B"), functionDepth), 0, 255)
        );
      case "neo_fill": {
        const brightness = clamp(await evaluate(inputBlock(block, "BRIGHTNESS"), functionDepth), 0, 255);
        const color = block.getFieldValue("COLOR").split(",").map(Number);
        return sendAction("NEOSET", 255, ...color.map(channel => Math.round(channel * brightness / 255)));
      }
      case "neo_clear":
        return sendAction("NEOCLEAR");
      case "mp3_begin":
        if (block.getFieldValue("RX") === block.getFieldValue("TX")) {
          throw new Error("DFPlayer RX와 TX는 서로 다른 핀을 선택하세요.");
        }
        return sendAction(
          "MP3BEGIN",
          block.getFieldValue("RX"),
          block.getFieldValue("TX"),
          clamp(await evaluate(inputBlock(block, "VOLUME"), functionDepth), 0, 30)
        );
      case "mp3_play":
        return sendAction("MP3PLAY", clamp(await evaluate(inputBlock(block, "TRACK"), functionDepth), 1, 2999));
      case "mp3_play_for":
        await sendAction("MP3PLAY", clamp(await evaluate(inputBlock(block, "TRACK"), functionDepth), 1, 2999));
        await executionSleep(clamp(await evaluate(inputBlock(block, "SECONDS"), functionDepth), 0, 3600) * 1000);
        if (!runCancelled) await sendAction("MP3STOP");
        return;
      case "mp3_volume":
        return sendAction("MP3VOL", clamp(await evaluate(inputBlock(block, "VOLUME"), functionDepth), 0, 30));
      case "mp3_stop":
        return sendAction("MP3STOP");
      case "bt_begin":
        lastBluetoothValue = "";
        lastBluetoothValueAt = 0;
        if (block.getFieldValue("RX") === block.getFieldValue("TX")) {
          throw new Error("Bluetooth RX와 TX는 서로 다른 핀을 선택하세요.");
        }
        return sendAction("BTBEGIN", block.getFieldValue("RX"), block.getFieldValue("TX"), block.getFieldValue("BAUD"));
      case "bt_send":
        return sendAction("BTSEND", encodeHex(await evaluate(inputBlock(block, "VALUE"), functionDepth)));
      case "bt_send_many":
        return sendAction("BTRAW", encodeHex(await evaluate(inputBlock(block, "VALUE"), functionDepth)));
      case "bt_set_name":
        return sendAction(
          "BTNAME",
          block.getFieldValue("MODE"),
          encodeHex(await evaluate(inputBlock(block, "NAME"), functionDepth))
        );
      case "serial_print":
        return sendAction("PRINT", encodeHex(await evaluate(inputBlock(block, "VALUE"), functionDepth)));
      case "speech_speak":
        return speakSpeech(await evaluate(inputBlock(block, "VALUE"), functionDepth));
      case "speech_stop":
        stopSpeechRecognition();
        return;
      case "my_function_call": {
        if (functionDepth > 12) throw new Error("내 블록 호출이 너무 깊습니다.");
        const definition = workspace.getAllBlocks(false).find(candidate =>
          candidate.type === "my_function_def" &&
          candidate.getFieldValue("NAME") === block.getFieldValue("NAME")
        );
        if (definition) await executeChain(definition.getInputTargetBlock("DO"), functionDepth + 1);
        return;
      }
      default:
        return;
    }
  }

  async function stopWorkspace() {
    runCancelled = true;
    aiSessionReady = false;
    speechPendingCommands = 0;
    speechExecutionQueue = Promise.resolve();
    stopSpeechRecognition("블록과 AI 음성인식을 정지했습니다.");
    try {
      if (runtimeReady) await sendAction("STOP");
      toast("블록과 출력 동작을 정지했습니다.");
    } catch (_) {}
  }

  function projectData() {
    return {
      format: "onemaker-arduino-studio",
      version: 1,
      name: $("#projectName").value.trim() || "나의 아두이노 프로젝트",
      board: $("#boardType").value,
      workspace: Blockly.serialization.workspaces.save(workspace)
    };
  }

  function scheduleAutosave() {
    clearTimeout(scheduleAutosave.timer);
    scheduleAutosave.timer = setTimeout(() => {
      const save = () => {
        autosaveIdleHandle = null;
        const data = projectData();
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (_) {}
        window.dispatchEvent(new CustomEvent("onemaker:project-change", { detail: data }));
      };
      if ("requestIdleCallback" in window) {
        if (autosaveIdleHandle) window.cancelIdleCallback(autosaveIdleHandle);
        autosaveIdleHandle = window.requestIdleCallback(save, { timeout: 1500 });
      } else {
        save();
      }
    }, 700);
  }

  function restoreAutosave() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      loadProjectData(JSON.parse(raw));
    } catch (_) {}
  }

  function loadProjectData(data) {
    if (!data?.workspace) throw new Error("OneMaker Arduino 프로젝트 파일이 아닙니다.");
    aiSessionReady = false;
    workspace.clear();
    if (["uno", "nano", "nanoOldBootloader", "mega"].includes(data.board)) $("#boardType").value = data.board;
    Blockly.serialization.workspaces.load(data.workspace, workspace);
    migrateLegacyWakeWord();
    $("#projectName").value = data.name || "나의 아두이노 프로젝트";
    updateBoardTitle();
    refreshCode();
  }

  function migrateLegacyWakeWord() {
    for (const block of workspace.getAllBlocks(false)) {
      if (block.type === "speech_wake_word" && String(block.getFieldValue("WAKE") || "").trim() === "지니야") {
        block.setFieldValue("친구야", "WAKE");
      }
    }
  }

  function saveProject() {
    const data = projectData();
    downloadBlob(`${safeFilename(data.name)}.omarduino`, JSON.stringify(data, null, 2), "application/json");
    toast("프로젝트 파일을 저장했습니다.");
  }

  window.OneMakerProjectApi = {
    getData: projectData,
    loadData(data) {
      loadProjectData(data);
      scheduleAutosave();
    },
    toast
  };

  async function openProject(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      loadProjectData(JSON.parse(await file.text()));
      scheduleAutosave();
      toast("프로젝트를 열었습니다.");
    } catch (error) {
      toast(`파일 열기 실패: ${error.message}`);
    }
  }

  function safeFilename(value) {
    return String(value || "arduino-project").replace(/[\\/:*?"<>|]+/g, "-").trim() || "arduino-project";
  }

  function downloadBlob(filename, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function copySelectedBlock() {
    const block = selectedBlockId && workspace.getBlockById(selectedBlockId);
    if (!block) return toast("복사할 블록을 먼저 선택하세요.");
    copiedBlockState = Blockly.serialization.blocks.save(block, { addCoordinates: false, addInputBlocks: true, addNextBlocks: true });
    toast("선택한 블록을 복사했습니다.");
  }

  function pasteBlock() {
    if (!copiedBlockState) return toast("먼저 블록을 복사하세요.");
    try {
      const state = JSON.parse(JSON.stringify(copiedBlockState));
      delete state.id;
      const block = Blockly.serialization.blocks.append(state, workspace);
      if (block) block.moveBy(28, 28);
      toast("블록을 붙여넣었습니다.");
    } catch (error) {
      toast(`붙여넣기 실패: ${error.message}`);
    }
  }

  function deleteSelectedBlock() {
    const block = selectedBlockId && workspace.getBlockById(selectedBlockId);
    if (!block) return toast("삭제할 블록을 먼저 선택하세요.");
    block.dispose(true);
  }

  function clearWorkspace() {
    if (!confirm("모든 블록을 지울까요?")) return;
    aiSessionReady = false;
    workspace.clear();
    refreshCode();
    scheduleAutosave();
  }

  function loadExample(showMessage) {
    aiSessionReady = false;
    workspace.clear();
    const state = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: "arduino_start", x: 40, y: 35,
            next: { block: {
              type: "lcd_begin",
              fields: { ADDRESS: "39", SIZE: "16x2" },
              next: { block: {
                type: "led_digital",
                fields: { PIN: "13", STATE: "0" }
              } }
            } }
          },
          {
            type: "arduino_loop", x: 390, y: 35,
            next: { block: {
              type: "lcd_print",
              inputs: {
                ROW: numberShadow(0),
                COL: numberShadow(0),
                VALUE: { block: { type: "sensor_analog", fields: { SENSOR: "light", PIN: "0" } } }
              },
              next: { block: {
                type: "serial_print",
                inputs: { VALUE: { block: { type: "sensor_analog", fields: { SENSOR: "light", PIN: "0" } } } },
                next: { block: {
                  type: "control_wait",
                  inputs: { SECONDS: numberShadow(0.5) }
                } }
              } }
            } }
          }
        ]
      }
    };
    Blockly.serialization.workspaces.load(state, workspace);
    workspace.scrollCenter();
    refreshCode();
    scheduleAutosave();
    if (showMessage) toast("조도센서와 LCD 예제를 불러왔습니다.");
  }

  function copyCode() {
    if (codeDirty) refreshCode();
    navigator.clipboard?.writeText($("#codeView").value)
      .then(() => toast("Arduino 코드를 복사했습니다."))
      .catch(() => toast("코드를 직접 선택해 복사해주세요."));
  }

  function downloadIno() {
    if (codeDirty) refreshCode();
    const name = safeFilename($("#projectName").value).replace(/\s+/g, "_");
    downloadBlob(`${name}.ino`, $("#codeView").value, "text/x-c++src");
    toast("Arduino INO 파일을 저장했습니다.");
  }

  function refreshCode() {
    if (!workspace) return;
    try {
      $("#codeView").value = generateArduinoCode();
    } catch (error) {
      $("#codeView").value = `// 코드 생성 오류: ${error.message}`;
    }
    codeDirty = false;
  }

  function scheduleCodeRefresh() {
    clearTimeout(codeRefreshTimer);
    // Arduino C++ generation walks the full workspace. Do it only when viewed.
    if (activeSideTab !== "code" || document.hidden) return;
    codeRefreshTimer = setTimeout(() => {
      codeRefreshTimer = null;
      refreshCode();
    }, 180);
  }

  function cppIdentifier(value, prefix = "value") {
    const cleaned = String(value || "").normalize("NFKD")
      .replace(/[^\w\u3131-\uD79D]+/g, "_")
      .replace(/^(\d)/, "_$1");
    const ascii = cleaned.replace(/[^\x00-\x7F]/g, character => `u${character.charCodeAt(0).toString(16)}`);
    return `${prefix}_${ascii || "item"}`;
  }

  function cppVariable(block) {
    const variable = block.getField("VAR")?.getVariable();
    return cppIdentifier(variable?.name || block.getFieldValue("VAR"), "var");
  }

  function cppString(value) {
    return JSON.stringify(String(value ?? ""))
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  function cppInput(block, name, fallback = "0") {
    return cppExpression(block?.getInputTargetBlock(name)) || fallback;
  }

  function dhtSensorType(block) {
    return block.getFieldValue("TYPE") === "22" ? "22" : "11";
  }

  function dhtName(pin, type) {
    return `dht_${pin}_${type}`;
  }

  function functionCppName(name, returnsValue = false) {
    return cppIdentifier(name, returnsValue ? "valueBlock" : "myBlock");
  }

  function cppExpression(block) {
    if (!block) return "0";
    switch (block.type) {
      case "math_number": return String(Number(block.getFieldValue("NUM")) || 0);
      case "text": return cppString(block.getFieldValue("TEXT"));
      case "logic_boolean": return block.getFieldValue("BOOL") === "TRUE" ? "true" : "false";
      case "variables_get": return cppVariable(block);
      case "operator_integer": return `operatorInteger(${cppInput(block, "VALUE")})`;
      case "operator_random": return `operatorRandom(${cppInput(block, "FROM")}, ${cppInput(block, "TO")})`;
      case "operator_join": return `(operatorText(${cppInput(block, "A", '\"\"')}) + operatorText(${cppInput(block, "B", '\"\"')}))`;
      case "operator_map": return `operatorMap(${["VALUE", "IN_MIN", "IN_MAX", "OUT_MIN", "OUT_MAX"].map(name => cppInput(block, name)).join(", ")})`;
      case "math_arithmetic": {
        const left = cppInput(block, "A");
        const right = cppInput(block, "B");
        const operators = { ADD: "+", MINUS: "-", MULTIPLY: "*", DIVIDE: "/" };
        const operation = block.getFieldValue("OP");
        return operation === "POWER" ? `pow(${left}, ${right})` : `(${left} ${operators[operation] || "+"} ${right})`;
      }
      case "logic_compare": {
        const operators = { EQ: "==", NEQ: "!=", LT: "<", LTE: "<=", GT: ">", GTE: ">=" };
        return `(${cppInput(block, "A")} ${operators[block.getFieldValue("OP")] || "=="} ${cppInput(block, "B")})`;
      }
      case "logic_operation":
        return `(${cppInput(block, "A", "false")} ${block.getFieldValue("OP") === "AND" ? "&&" : "||"} ${cppInput(block, "B", "false")})`;
      case "logic_negate": return `(!${cppInput(block, "BOOL", "false")})`;
      case "text_join": {
        const parts = [];
        for (let index = 0; block.getInput(`ADD${index}`); index++) parts.push(`String(${cppInput(block, `ADD${index}`, '""')})`);
        return parts.length ? parts.join(" + ") : 'String("")';
      }
      case "sensor_analog":
      case "sensor_light":
      case "sensor_soil": return `analogRead(A${block.getFieldValue("PIN")})`;
      case "pin_digital_read": return `readDigitalPin(${block.getFieldValue("PIN")})`;
      case "pin_analog_read": return `analogRead(A${block.getFieldValue("PIN")})`;
      case "sensor_button": return `(readDigitalPin(${block.getFieldValue("PIN")}) == 1)`;
      case "sensor_push_button":
      case "sensor_tact_button": return `(readDigitalPin(${block.getFieldValue("PIN")}) == 1)`;
      case "ttp229_key": return `readTtp229(${block.getFieldValue("SCL")}, ${block.getFieldValue("SDO")})`;
      case "piano_frequency": return `pianoFrequency(${cppInput(block, "KEY")}, ${block.getFieldValue("HIGH")})`;
      case "sensor_ultrasonic": return `readUltrasonic(${block.getFieldValue("TRIG")}, ${block.getFieldValue("ECHO")})`;
      case "sensor_dht":
      case "sensor_dht_simple": {
        const object = dhtName(block.getFieldValue("PIN"), dhtSensorType(block));
        return `${object}.${block.getFieldValue("FIELD") === "humidity" ? "readHumidity" : "readTemperature"}()`;
      }
      case "sensor_dust": return `readDust(${block.getFieldValue("LED_PIN")}, A${block.getFieldValue("ANALOG_PIN")})`;
      case "husky_seen": return `huskySeen(${cppInput(block, "ID")})`;
      case "husky_value":
        return `huskyValue(${cppInput(block, "ID")}, ${{ x: 1, y: 2, width: 3, height: 4 }[block.getFieldValue("FIELD")] || 1})`;
      case "bt_available": return "(bluetooth.listen(), bluetooth.available() > 0)";
      case "bt_read": return "readBluetoothLine()";
      case "bt_received_item": return `readBluetoothItem(${cppInput(block, "COUNT")}, ${cppInput(block, "INDEX")})`;
      case "bt_value_equals": return `(readBluetoothLine() == String(${cppInput(block, "VALUE", '""')}))`;
      case "speech_result": return "aiSpeechResult";
      case "speech_number": return "aiSpeechNumber";
      case "my_function_call_value":
        return `${functionCppName(block.getFieldValue("NAME"), true)}()`;
      default: return "0";
    }
  }

  function cppChain(firstBlock, indent = "  ") {
    let code = "";
    let block = firstBlock;
    while (block) {
      code += cppStatement(block, indent);
      block = block.getNextBlock();
    }
    return code;
  }

  function cppStatement(block, indent = "  ") {
    const line = value => `${indent}${value}\n`;
    switch (block.type) {
      case "control_stop": return line("while (true) { delay(100); } // 실행 멈추기 · 출력은 마지막 상태 유지");
      case "control_wait": return line(`delay((unsigned long)((${cppInput(block, "SECONDS")}) * 1000.0f));`);
      case "control_forever":
        return line("while (true) {") + cppChain(block.getInputTargetBlock("DO"), `${indent}  `) + line("}");
      case "controls_repeat_ext": {
        const index = `repeat_${block.id.replace(/\W/g, "").slice(0, 6)}`;
        return line(`for (long ${index} = 0; ${index} < (${cppInput(block, "TIMES")}); ${index}++) {`)
          + cppChain(block.getInputTargetBlock("DO"), `${indent}  `) + line("}");
      }
      case "controls_if": {
        let code = "";
        for (let index = 0; block.getInput(`IF${index}`); index++) {
          code += line(`${index ? "} else if" : "if"} (${cppInput(block, `IF${index}`, "false")}) {`);
          code += cppChain(block.getInputTargetBlock(`DO${index}`), `${indent}  `);
        }
        if (block.getInput("ELSE")) {
          code += line("} else {");
          code += cppChain(block.getInputTargetBlock("ELSE"), `${indent}  `);
        }
        return code + line("}");
      }
      case "variables_set": return line(`${cppVariable(block)} = ${cppInput(block, "VALUE")};`);
      case "math_change": return line(`${cppVariable(block)} += ${cppInput(block, "DELTA")};`);
      case "pin_digital_write":
      case "dc_motor_digital":
        return line(`pinMode(${block.getFieldValue("PIN")}, OUTPUT);`)
          + line(`digitalWrite(${block.getFieldValue("PIN")}, ${block.getFieldValue("STATE") === "1" ? "HIGH" : "LOW"});`);
      case "pin_pwm_write":
      case "dc_motor_pwm":
        return line(`pinMode(${block.getFieldValue("PIN")}, OUTPUT);`)
          + line(`analogWrite(${block.getFieldValue("PIN")}, constrain(${cppInput(block, "VALUE")}, 0, 255));`);
      case "led_digital":
        return line(`pinMode(${block.getFieldValue("PIN")}, OUTPUT);`)
          + line(`digitalWrite(${block.getFieldValue("PIN")}, ${block.getFieldValue("STATE") === "1" ? "HIGH" : "LOW"});`);
      case "led_pwm":
        return line(`pinMode(${block.getFieldValue("PIN")}, OUTPUT);`)
          + line(`analogWrite(${block.getFieldValue("PIN")}, constrain(${cppInput(block, "VALUE")}, 0, 255));`);
      case "motor_set":
        return line(`setMotor(${block.getFieldValue("IN1")}, ${block.getFieldValue("IN2")}, ${cppInput(block, "SPEED")});`);
      case "motor_stop":
        return line(`setMotor(${block.getFieldValue("IN1")}, ${block.getFieldValue("IN2")}, 0);`);
      case "stepper_28byj_rotate": {
        return line(`rotate28BYJ48(${block.getFieldValue("DIRECTION")}, ${block.getFieldValue("RPM")}, ${cppInput(block, "ANGLE")});`);
      }
      case "stepper_28byj_release":
        return line("release28BYJ48();");
      case "servo_write":
        return line(`${cppIdentifier(block.getFieldValue("PIN"), "servo")}.write(constrain(${cppInput(block, "ANGLE")}, 0, 180));`);
      case "servo_write_for": {
        const suffix = block.id.replace(/\W/g, "").slice(0, 6);
        const servo = cppIdentifier(block.getFieldValue("PIN"), "servo");
        return line("{")
          + line(`  int servoFrom_${suffix} = constrain((int)round(${cppInput(block, "FROM")}), 0, 180);`)
          + line(`  int servoTo_${suffix} = constrain((int)round(${cppInput(block, "TO")}), 0, 180);`)
          + line(`  int servoSteps_${suffix} = abs(servoTo_${suffix} - servoFrom_${suffix});`)
          + line(`  int servoDirection_${suffix} = servoTo_${suffix} >= servoFrom_${suffix} ? 1 : -1;`)
          + line(`  unsigned long servoDuration_${suffix} = max(0.0, (double)(${cppInput(block, "SECONDS")})) * 1000.0;`)
          + line(`  ${servo}.write(servoFrom_${suffix});`)
          + line(`  unsigned long servoStarted_${suffix} = millis();`)
          + line(`  if (!servoSteps_${suffix}) delay(servoDuration_${suffix});`)
          + line(`  for (int servoStep_${suffix} = 1; servoStep_${suffix} <= servoSteps_${suffix}; servoStep_${suffix}++) {`)
          + line(`    unsigned long servoDue_${suffix} = servoDuration_${suffix} / servoSteps_${suffix} * servoStep_${suffix} + (servoDuration_${suffix} % servoSteps_${suffix}) * servoStep_${suffix} / servoSteps_${suffix};`)
          + line(`    unsigned long servoElapsed_${suffix} = millis() - servoStarted_${suffix};`)
          + line(`    if (servoElapsed_${suffix} < servoDue_${suffix}) delay(servoDue_${suffix} - servoElapsed_${suffix});`)
          + line(`    ${servo}.write(servoFrom_${suffix} + servoDirection_${suffix} * servoStep_${suffix});`)
          + line("  }") + line("}");
      }
      case "servo_detach":
        return line(`${cppIdentifier(block.getFieldValue("PIN"), "servo")}.detach();`);
      case "buzzer_hold":
        return line(`{ long hz = constrain((long)(${cppInput(block, "FREQ")}), 0L, 20000L); if (hz > 0) tone(${block.getFieldValue("PIN")}, max(20L, hz)); else noTone(${block.getFieldValue("PIN")}); }`);
      case "buzzer_note": {
        const durationMs = Math.round(Number(block.getFieldValue("SECONDS")) * 1000);
        return line(`tone(${block.getFieldValue("PIN")}, ${Number(block.getFieldValue("NOTE"))}, ${durationMs}UL);`)
          + line(`delay(${durationMs}UL);`);
      }
      case "buzzer_tone":
        return line(`tone(${block.getFieldValue("PIN")}, ${cppInput(block, "FREQ")}, (unsigned long)(${cppInput(block, "SECONDS")}) * 1000UL);`);
      case "buzzer_stop": return line(`noTone(${block.getFieldValue("PIN")});`);
      case "lcd_begin": return line("lcd.init();") + line("lcd.backlight();");
      case "lcd_print":
        return line(`lcd.setCursor(${cppInput(block, "COL")}, ${cppInput(block, "ROW")});`)
          + line(`lcd.print(${cppInput(block, "VALUE", '""')});`);
      case "lcd_clear": return line("lcd.clear();");
      case "oled_begin":
        return line("Wire.begin();")
          + line(`oled.begin(&Adafruit128x64, 0x${Number(block.getFieldValue("ADDRESS")).toString(16).toUpperCase()});`)
          + line("oled.setFont(System5x7);")
          + line(`oled.set${block.getFieldValue("SIZE") === "2" ? "2" : "1"}X();`)
          + line(`oledTextScale = ${block.getFieldValue("SIZE") === "2" ? "2" : "1"};`)
          + line("oled.clear();");
      case "oled_print":
        return line(`oled.setCursor(constrain(${cppInput(block, "COL")}, 0, oledTextScale == 2 ? 10 : 15) * 6 * oledTextScale, constrain(${cppInput(block, "ROW")}, 0, oledTextScale == 2 ? 3 : 7) * oledTextScale);`)
          + line(`oled.print(${cppInput(block, "VALUE", '\"\"')});`);
      case "oled_clear": return line("oled.clear();");
      case "husky_algorithm": return line(`setHuskyAlgorithm(${block.getFieldValue("ALGORITHM")});`);
      case "neo_strip_begin": {
        const strip = `strips[${block.getFieldValue("CHANNEL")} - 1]`;
        return line(`${strip}.updateType(NEO_GRB + NEO_KHZ800);`)
          + line(`${strip}.setPin(${block.getFieldValue("PIN")});`)
          + line(`${strip}.updateLength(constrain(${cppInput(block, "COUNT")}, 1, 60));`)
          + line(`${strip}.begin(); ${strip}.clear(); ${strip}.show();`);
      }
      case "neo_strip_set": {
        const strip = `strips[${block.getFieldValue("CHANNEL")} - 1]`;
        return line(`${strip}.setPixelColor(${cppInput(block, "INDEX")}, ${strip}.Color(${cppInput(block, "R")}, ${cppInput(block, "G")}, ${cppInput(block, "B")}));`)
          + line(`${strip}.show();`);
      }
      case "neo_strip_clear": {
        const strip = `strips[${block.getFieldValue("CHANNEL")} - 1]`;
        return line(`${strip}.clear(); ${strip}.show();`);
      }
      case "neo_begin": return line("pixels.begin();") + line("pixels.clear();") + line("pixels.show();");
      case "neo_set":
        return line(`pixels.setPixelColor(${cppInput(block, "INDEX")}, pixels.Color(${cppInput(block, "R")}, ${cppInput(block, "G")}, ${cppInput(block, "B")}));`)
          + line("pixels.show();");
      case "neo_fill": {
        const brightness = `constrain(${cppInput(block, "BRIGHTNESS")}, 0, 255)`;
        const channels = block.getFieldValue("COLOR").split(",").map(Number)
          .map(channel => channel === 255 ? brightness : channel ? `((${brightness}) * ${channel}L / 255)` : "0");
        return line(`pixels.fill(pixels.Color(${channels.join(", ")}));`) + line("pixels.show();");
      }
      case "neo_clear": return line("pixels.clear();") + line("pixels.show();");
      case "mp3_begin":
        return line("initializeMp3();")
          + line(`sendMp3Command(0x06, constrain(${cppInput(block, "VOLUME")}, 0, 30));`);
      case "mp3_play": return line(`sendMp3Command(0x03, ${cppInput(block, "TRACK")});`);
      case "mp3_play_for":
        return line(`sendMp3Command(0x03, ${cppInput(block, "TRACK")});`)
          + line(`delay((unsigned long)max(0.0, (double)(${cppInput(block, "SECONDS")})) * 1000UL);`)
          + line("sendMp3Command(0x16, 0);");
      case "mp3_volume": return line(`sendMp3Command(0x06, constrain(${cppInput(block, "VOLUME")}, 0, 30));`);
      case "mp3_stop": return line("sendMp3Command(0x16, 0);");
      case "bt_begin": return line(`bluetooth.begin(${block.getFieldValue("BAUD")});`);
      case "bt_send": return line(`bluetooth.println(${cppInput(block, "VALUE", '""')});`);
      case "bt_send_many": return line(`bluetooth.print(${cppInput(block, "VALUE", '""')});`);
      case "bt_set_name": return line(`setBluetoothName(String(${cppInput(block, "NAME", '""')}), ${block.getFieldValue("MODE")});`);
      case "serial_print": return line(`Serial.println(${cppInput(block, "VALUE", '""')});`);
      case "speech_speak": return line("// AI 음성합성은 웹앱의 ④ AI 음성 실행에서 동작합니다.");
      case "speech_stop": return line("// AI 음성인식 중지: 웹앱 전용 블록");
      case "my_function_call": return line(`${functionCppName(block.getFieldValue("NAME"))}();`);
      default: return "";
    }
  }

  function firstBlockOfType(type) {
    return workspace.getAllBlocks(false).find(block => block.type === type) || null;
  }

  function numericInputValue(block, inputName, fallback) {
    const input = block?.getInputTargetBlock(inputName);
    return input?.type === "math_number" ? Number(input.getFieldValue("NUM")) || fallback : fallback;
  }

  function collectHardware() {
    const all = workspace.getAllBlocks(false);
    const types = new Set(all.map(block => block.type));
    const dht = new Map();
    const servoPins = new Set();
    all.filter(block => block.type === "sensor_dht" || block.type === "sensor_dht_simple").forEach(block => {
      const pin = block.getFieldValue("PIN");
      const type = dhtSensorType(block);
      dht.set(`${pin}:${type}`, { pin, type });
    });
    all.filter(block => ["servo_write", "servo_write_for", "servo_detach"].includes(block.type))
      .forEach(block => servoPins.add(block.getFieldValue("PIN")));
    const lcdBlock = firstBlockOfType("lcd_begin");
    const [lcdColumns, lcdRows] = (lcdBlock?.getFieldValue("SIZE") || "16x2").split("x").map(Number);
    const neoBlock = firstBlockOfType("neo_begin");
    const btBlock = firstBlockOfType("bt_begin");
    const mp3Block = firstBlockOfType("mp3_begin");
    return {
      all,
      types,
      dht: [...dht.values()],
      servoPins: [...servoPins],
      lcd: {
        enabled: [...types].some(type => type.startsWith("lcd_")),
        address: Number(lcdBlock?.getFieldValue("ADDRESS") || 39),
        columns: lcdColumns || 16,
        rows: lcdRows || 2
      },
      oled: {
        enabled: [...types].some(type => type.startsWith("oled_"))
      },
      neo: {
        enabled: [...types].some(type => type.startsWith("neo_")),
        pin: Number(neoBlock?.getFieldValue("PIN") || 6),
        count: numericInputValue(neoBlock, "COUNT", 8)
      },
      bluetooth: {
        enabled: [...types].some(type => type.startsWith("bt_")),
        rx: Number(btBlock?.getFieldValue("RX") || 2),
        tx: Number(btBlock?.getFieldValue("TX") || 3)
      },
      mp3: {
        enabled: [...types].some(type => type.startsWith("mp3_")),
        rx: Number(mp3Block?.getFieldValue("RX") || 10),
        tx: Number(mp3Block?.getFieldValue("TX") || 11)
      },
      husky: {
        enabled: [...types].some(type => type.startsWith("husky_"))
      }
    };
  }

  function generateArduinoCode() {
    const hardware = collectHardware();
    const includes = [];
    if (hardware.dht.length) includes.push("#include <DHT.h>");
    if (hardware.servoPins.length) includes.push("#include <Servo.h>");
    if (hardware.lcd.enabled) includes.push("#include <Wire.h>", "#include <LiquidCrystal_I2C.h>");
    if (hardware.oled.enabled) includes.push("#include <Wire.h>", "#include <SSD1306Ascii.h>", "#include <SSD1306AsciiWire.h>");
    if (hardware.neo.enabled) includes.push("#include <Adafruit_NeoPixel.h>");
    if (hardware.bluetooth.enabled || hardware.mp3.enabled) includes.push("#include <SoftwareSerial.h>");
    if (hardware.husky.enabled) includes.push("#include <Wire.h>", "#include <HUSKYLENS.h>");

    const globals = [];
    hardware.dht.forEach(({ pin, type }) => globals.push(`DHT ${dhtName(pin, type)}(${pin}, DHT${type});`));
    hardware.servoPins.forEach(pin => globals.push(`Servo ${cppIdentifier(pin, "servo")};`));
    if (hardware.lcd.enabled) globals.push(`LiquidCrystal_I2C lcd(0x${hardware.lcd.address.toString(16).toUpperCase()}, ${hardware.lcd.columns}, ${hardware.lcd.rows});`);
    if (hardware.oled.enabled) globals.push("SSD1306AsciiWire oled;", "uint8_t oledTextScale = 1;");
    if ([...hardware.types].some(type => type.startsWith("neo_strip_"))) globals.push("Adafruit_NeoPixel strips[7];");
    if (hardware.neo.enabled) globals.push(`Adafruit_NeoPixel pixels(${hardware.neo.count}, ${hardware.neo.pin}, NEO_GRB + NEO_KHZ800);`);
    if (hardware.bluetooth.enabled) globals.push(`SoftwareSerial bluetooth(${hardware.bluetooth.rx}, ${hardware.bluetooth.tx}); // Arduino RX, TX`);
    const hardwareMp3 = isMega() && hardware.mp3.rx === 19 && hardware.mp3.tx === 18;
    if (hardware.mp3.enabled) globals.push(hardwareMp3 ? "HardwareSerial &mp3Serial = Serial1;" : `SoftwareSerial mp3Serial(${hardware.mp3.rx}, ${hardware.mp3.tx}); // Arduino RX, TX`);
    if (hardware.husky.enabled) globals.push("HUSKYLENS huskylens;", "bool huskyReady = false;", "int8_t activeHuskyAlgorithm = -1;");
    if ([...hardware.types].some(type => type.startsWith("speech_"))) {
      globals.push('String aiSpeechResult = "";', "double aiSpeechNumber = 0;");
    }
    workspace.getVariableMap().getAllVariables().forEach(variable => {
      globals.push(`double ${cppIdentifier(variable.name, "var")} = 0;`);
    });

    const helpers = [];
    if (["ttp229_key", "piano_frequency"].some(type => hardware.types.has(type))) helpers.push(TTP229_CPP);
    if (["operator_integer", "operator_random", "operator_map"].some(type => hardware.types.has(type))) helpers.push(`
float operatorInteger(float value) {
  return isfinite(value) ? truncf(value) : 0;
}
float operatorRandom(float from, float to) {
  from = operatorInteger(from);
  to = operatorInteger(to);
  float low = min(from, to), high = max(from, to);
  static uint32_t state = 0;
  if (!state) state = micros() | 1UL;
  state ^= state << 13;
  state ^= state >> 17;
  state ^= state << 5;
  float unit = (state >> 8) * (1.0f / 16777216.0f);
  float value = low + truncf((high - low + 1) * unit);
  return min(high, value);
}
float operatorMap(float value, float inMin, float inMax, float outMin, float outMax) {
  return inMin == inMax ? outMin : (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}
`);
    if (hardware.types.has("operator_join")) helpers.push(`
String operatorText(const String &value) { return value; }
String operatorText(const char *value) { return String(value); }
String operatorText(double value) {
  String text(value, 2);
  while (text.endsWith("0") && text.indexOf('.') >= 0) text.remove(text.length() - 1);
  if (text.endsWith(".")) text.remove(text.length() - 1);
  return text;
}`);
    if (["pin_digital_read", "sensor_button", "sensor_push_button", "sensor_tact_button"].some(type => hardware.types.has(type))) helpers.push(`
int readDigitalPin(uint8_t pin) {
  pinMode(pin, INPUT);
  return digitalRead(pin);
}`);
    if (hardware.types.has("sensor_ultrasonic")) helpers.push(`
long readUltrasonic(uint8_t trigPin, uint8_t echoPin) {
  pinMode(trigPin, OUTPUT);
  pinMode(echoPin, INPUT);
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  unsigned long duration = pulseIn(echoPin, HIGH, 30000UL);
  return duration ? duration / 58 : 0;
}`);
    if (hardware.types.has("sensor_dust")) helpers.push(`
int readDust(uint8_t ledPin, uint8_t analogPin) {
  pinMode(ledPin, OUTPUT);
  digitalWrite(ledPin, LOW);
  delayMicroseconds(280);
  int value = analogRead(analogPin);
  delayMicroseconds(40);
  digitalWrite(ledPin, HIGH);
  delayMicroseconds(9680);
  return value;
}`);
    if (hardware.types.has("motor_set") || hardware.types.has("motor_stop")) helpers.push(`
void setMotor(uint8_t pin1, uint8_t pin2, int speedValue) {
  speedValue = constrain(speedValue, -255, 255);
  pinMode(pin1, OUTPUT);
  pinMode(pin2, OUTPUT);
  if (speedValue > 0) {
    analogWrite(pin1, speedValue);
    analogWrite(pin2, 0);
  } else if (speedValue < 0) {
    analogWrite(pin1, 0);
    analogWrite(pin2, -speedValue);
  } else {
    analogWrite(pin1, 0);
    analogWrite(pin2, 0);
  }
}`);
    if (hardware.types.has("stepper_28byj_rotate") || hardware.types.has("stepper_28byj_release")) helpers.push(`
void release28BYJ48() {
  DDRB |= 0x0F;
  PORTB &= 0xF0;
}

void rotate28BYJ48(int direction, uint8_t rpm, float degrees) {
  const uint8_t phases[4] = {0x09, 0x03, 0x06, 0x0C};
  rpm = constrain(rpm, 1, 15);
  unsigned long steps = max(0.0f, degrees) * 2048.0f / 360.0f + 0.5f;
  unsigned int stepDelay = 29297.0f / rpm;
  uint8_t phase = 0;
  DDRB |= 0x0F;
  while (steps--) {
    PORTB = (PORTB & 0xF0) | phases[phase];
    phase = (phase + (direction < 0 ? 3 : 1)) & 3;
    delayMicroseconds(stepDelay);
  }
}`);
    if (hardware.husky.enabled) helpers.push(`
bool ensureHusky() {
  if (huskyReady) return true;
  Wire.begin();
  Wire.setClock(100000);
  delay(100);
  huskyReady = huskylens.begin(Wire);
  return huskyReady;
}

bool fetchHuskyResult(int id, HUSKYLENSResult &result) {
  if (!ensureHusky() || !huskylens.requestBlocks(id)) {
    huskyReady = false;
    return false;
  }
  while (huskylens.available()) {
    HUSKYLENSResult candidate = huskylens.read();
    if (candidate.command == COMMAND_RETURN_BLOCK && candidate.ID == id) {
      result = candidate;
      return true;
    }
  }
  return false;
}

bool huskySeen(int id) {
  HUSKYLENSResult result;
  return fetchHuskyResult(id, result);
}

int huskyValue(int id, uint8_t field) {
  HUSKYLENSResult result;
  if (!fetchHuskyResult(id, result)) return 0;
  if (field == 1) return result.xCenter;
  if (field == 2) return result.yCenter;
  if (field == 3) return result.width;
  return result.height;
}

void setHuskyAlgorithm(uint8_t algorithm) {
  if (!ensureHusky() || activeHuskyAlgorithm == algorithm) return;
  if (huskylens.writeAlgorithm((protocolAlgorithm)algorithm)) {
    activeHuskyAlgorithm = algorithm;
    delay(300);
  }
}`);
    if (hardware.bluetooth.enabled && ["bt_read", "bt_received_item", "bt_value_equals"].some(type => hardware.types.has(type))) helpers.push(`
String readBluetoothLine() {
  bluetooth.listen();
  return bluetooth.readStringUntil('\\n');
}

String readBluetoothItem(int count, int index) {
  String value = readBluetoothLine();
  count = constrain(count, 1, 64);
  index = constrain(index, 1, count);
  value = value.substring(0, min(count, (int)value.length()));
  return index <= value.length() ? value.substring(index - 1, index) : String("");
}`);
    if (hardware.bluetooth.enabled && hardware.types.has("bt_set_name")) helpers.push(`
void setBluetoothName(const String &name, uint8_t mode) {
  bluetooth.listen();
  if (mode == 1) {
    bluetooth.print("AT+NAME=");
    bluetooth.print(name);
    bluetooth.print("\\r\\n");
  } else {
    bluetooth.print("AT+NAME");
    bluetooth.print(name);
  }
  delay(1000);
}`);
    if (hardware.mp3.enabled) helpers.push(`
void sendMp3Command(uint8_t command, uint16_t parameter) {
  uint8_t packet[10] = {0x7E, 0xFF, 0x06, command, 0x00,
    (uint8_t)(parameter >> 8), (uint8_t)parameter, 0, 0, 0xEF};
  uint16_t checksum = 0 - (0xFF + 0x06 + command + packet[4] + packet[5] + packet[6]);
  packet[7] = checksum >> 8;
  packet[8] = checksum;
  ${hardwareMp3 ? "" : "mp3Serial.listen();"}
  mp3Serial.write(packet, sizeof(packet));
  delay(120);
}

void initializeMp3() {
  mp3Serial.begin(9600);
  ${hardwareMp3 ? "" : "mp3Serial.listen();"}
  delay(100);
  sendMp3Command(0x0C, 0);  // DFPlayer reset
  delay(2200);              // Wait for the microSD card to become ready
  sendMp3Command(0x09, 2);  // Select TF/microSD card
  delay(300);
}`);

    const customFunctions = [];
    workspace.getTopBlocks(true).filter(block => block.type === "my_function_def").forEach(block => {
      customFunctions.push(`void ${functionCppName(block.getFieldValue("NAME"))}() {\n${cppChain(block.getInputTargetBlock("DO"), "  ")}}\n`);
    });
    workspace.getTopBlocks(true).filter(block => block.type === "my_function_def_value").forEach(block => {
      customFunctions.push(`double ${functionCppName(block.getFieldValue("NAME"), true)}() {\n${cppChain(block.getInputTargetBlock("DO"), "  ")}  return ${cppInput(block, "RETURN")};\n}\n`);
    });

    const aiHandlers = [];
    const wakeBlocks = workspace.getTopBlocks(true).filter(block => block.type === "speech_wake_word");
    const commandBlocks = workspace.getTopBlocks(true).filter(block => block.type === "speech_when_heard");
    if (wakeBlocks.length || commandBlocks.length) {
      const wakeSummary = wakeBlocks.map(block =>
        `// 호출어: ${cppString(block.getFieldValue("WAKE") || "친구야")} · 다음 명령 ${Number(block.getFieldValue("TIMEOUT")) || 8}초 대기`
      ).join("\n");
      let body = "  aiSpeechResult = recognizedText;\n  aiSpeechNumber = recognizedText.toFloat();\n";
      wakeBlocks.filter(block => block.getNextBlock()).forEach(block => {
        body += "  // 호출어 다음에 받은 음성 명령 조건\n";
        body += cppChain(block.getNextBlock(), "  ");
      });
      commandBlocks.forEach(block => {
        body += `  if (recognizedText.indexOf(${cppString(block.getFieldValue("COMMAND"))}) >= 0) {\n`;
        body += cppChain(block.getNextBlock(), "    ");
        body += "  }\n";
      });
      aiHandlers.push(`${wakeSummary}
// 브라우저가 음성을 인식하면 웹앱이 같은 동작을 USB로 Arduino에 전달합니다.
void handleAiSpeech(const String &recognizedText) {
${body}}
`);
    }

    const setupLines = ["  Serial.begin(115200);"];
    hardware.dht.forEach(({ pin, type }) => setupLines.push(`  ${dhtName(pin, type)}.begin();`));
    hardware.servoPins.forEach(pin => setupLines.push(`  ${cppIdentifier(pin, "servo")}.attach(${pin});`));
    const startBlocks = workspace.getTopBlocks(true).filter(block => block.type === "arduino_start");
    startBlocks.forEach(block => setupLines.push(cppChain(block.getNextBlock(), "  ").trimEnd()));

    const loopBlocks = workspace.getTopBlocks(true).filter(block => block.type === "arduino_loop");
    const loopBody = loopBlocks.map(block => cppChain(block.getNextBlock(), "  ")).join("");

    const speechNote = [...hardware.types].some(type => type.startsWith("speech_"))
      ? "// 주의: 마이크 음성인식과 음성합성은 웹앱에서 처리하며, 아래 AI 함수는 블록 동작을 C++로 보여줍니다.\n"
      : "";

    return `// OneMaker Arduino Studio
// 보드: ${$("#boardTitle").textContent}
// 생성일: ${new Date().toLocaleDateString("ko-KR")}
${speechNote}

${[...new Set(includes)].join("\n")}

${globals.join("\n")}
${helpers.join("\n")}

${customFunctions.join("\n")}
${aiHandlers.join("\n")}
void setup() {
${setupLines.filter(Boolean).join("\n")}
}

void loop() {
${loopBody || (aiHandlers.length ? "  // AI 음성 명령은 웹앱에서 감지되어 handleAiSpeech()의 동작을 실행합니다.\n" : "  // ‘계속 실행’ 블록을 추가하세요.\n")}}
`;
  }

  init();
})();
