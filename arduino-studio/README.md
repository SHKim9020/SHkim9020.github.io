# OneMaker Arduino UNO·Nano Studio

Arduino UNO R3와 ATmega328P Nano를 위한 수업용 Blockly 웹앱입니다.

## 실행 방식

1. 보드당 처음 한 번 브라우저에서 `OneMaker Arduino Runtime` HEX를 설치합니다.
2. Web Serial로 USB를 연결합니다.
3. `보드에 저장·실행`을 누르면 블록이 작은 보드 명령으로 변환되어 UNO·Nano의 EEPROM에 저장됩니다.
4. 저장이 끝나면 프로그램이 즉시 실행되며, USB를 분리한 뒤에도 전원만 연결하면 자동 실행됩니다.
5. I²C LCD, OLED, NeoPixel, MP3, Bluetooth를 포함한 지원 블록이 모두 같은 방식으로 웹에서 바로 저장됩니다.

블록코딩은 텍스트용 컴파일러를 내려받지 않고 실행합니다. 런타임은 보드당 처음 한 번만 설치하고, 이후 블록 프로그램은 보통 수 초 안에 저장합니다. EEPROM 프로그램 공간은 최대 1,015바이트이므로 수업용 중소 규모 프로젝트에 적합합니다. 직접 작성한 Arduino C++는 **텍스트 업로드** 탭에서 컴파일하고 USB로 올릴 수 있습니다.

오른쪽의 보드·빠른 테스트·텍스트 코드·시리얼 모니터 패널은 `접기` 버튼으로 축소할 수 있으며 선택 상태는 브라우저에 저장됩니다.

## 텍스트 업로드와 일반 시리얼

1. Chrome에서 **텍스트 업로드** 탭을 열고 스케치를 붙여넣습니다. UNO R3, Nano 또는 Nano 구형 부트로더를 선택하고 **컴파일**을 누릅니다. 처음 컴파일할 때 브라우저가 컴파일러를 다운로드하며, 스케치 처리는 브라우저 안에서 이뤄집니다.
2. 기존 시리얼 연결을 끊고 **USB 업로드**를 눌러 보드의 USB 포트를 선택합니다.
3. **시리얼 → 일반 시리얼**에서 스케치의 `Serial.begin()`과 같은 속도를 선택하고 상단 USB 버튼으로 다시 연결합니다.
4. 블록코딩으로 돌아갈 때는 USB 포트 연결을 끊고 OneMaker 런타임을 다시 설치한 뒤 **OneMaker 블록 런타임** 모드로 연결합니다.

브라우저 컴파일은 단일 스케치와 Wire, SPI, EEPROM, SoftwareSerial, Adafruit DHT, Adafruit Unified Sensor, LiquidCrystal_I2C를 지원합니다. 지원 목록에 없는 라이브러리가 필요하면 **지원 라이브러리와 로컬 컴파일 옵션**에서 기존 Arduino CLI 방식을 선택할 수 있습니다.

### 브라우저 컴파일러 구성

- 컴파일러 도구는 [AVR GCC WASM 0.2.0](https://www.npmjs.com/package/@horang-corp/avr-gcc-wasm/v/0.2.0)에서 브라우저가 직접 불러옵니다. [소스와 도구별 라이선스](https://github.com/horang-corp/avr-gcc-wasm/blob/main/THIRD_PARTY_NOTICES.md)
- 브라우저용 라이브러리 묶음은 [Arduino AVR Core 1.8.8](https://github.com/arduino/ArduinoCore-avr/tree/1.8.8), [Arduino AVR Toolchain](https://github.com/arduino/toolchain-avr), [avr-libc](https://github.com/avrdudes/avr-libc), [GCC](https://gcc.gnu.org/git.html), [Adafruit DHT 1.4.6](https://github.com/adafruit/DHT-sensor-library/tree/1.4.6), [Adafruit Unified Sensor 1.1.15](https://github.com/adafruit/Adafruit_Sensor/tree/1.1.15), [LiquidCrystal_I2C 2.0.0](https://github.com/markub3327/LiquidCrystal_I2C)을 사용합니다. 원본 라이선스는 각 소스에서 확인할 수 있습니다.
- [Arduino 텍스트 스튜디오](../arduino-text-studio/)의 추가 묶음은 [Servo 1.3.0](https://github.com/arduino-libraries/Servo/tree/1.3.0), [Adafruit NeoPixel 1.15.5](https://github.com/adafruit/Adafruit_NeoPixel/tree/1.15.5), [Adafruit SSD1306 2.5.16](https://github.com/adafruit/Adafruit_SSD1306/tree/2.5.16), [Adafruit GFX 1.12.5](https://github.com/adafruit/Adafruit-GFX-Library/tree/1.12.5), [Adafruit BusIO 1.17.4](https://github.com/adafruit/Adafruit_BusIO/tree/1.17.4)를 포함합니다. 재생성할 때는 아래 Python 명령 끝에 `--extra-libraries`를 붙입니다.
- 개발용 재생성 명령은 `arduino-cli core install arduino:avr@1.8.8` 및 `python3 arduino-studio/build-browser-avr.py ~/.arduino15`입니다.

## 온습도 그래프와 CSV

그래프 탭에서 장소를 입력합니다. 블록의 **시리얼에 출력** 또는 C++의 `Serial.println()`으로 한 번 측정할 때마다 `DATA,25.3,36.0` 형식의 한 줄을 보냅니다. `DATA,1,25.3,36.0`과 `Temp:25.3,Humi:36.0`도 인식합니다. 온도와 상대습도를 별도 그래프로 표시하고, **CSV 저장**으로 해당 탭을 연 동안 모은 측정시각·장소·회차·온도·습도를 내려받습니다.

## Android 앱 설치

1. Android Chrome에서 `/arduino-studio/`를 엽니다.
2. 상단의 `앱 설치`를 누르거나 Chrome의 `⋮ → 앱 설치(홈 화면에 추가)`를 선택합니다.
3. 홈 화면에 생성된 OneMaker 아이콘을 누르면 주소창 없는 독립 앱 화면으로 실행됩니다.

PWA 앱은 블록 작성·프로젝트 저장·열기를 지원합니다. Android Chrome은 Web Serial을 지원하지 않으므로 런타임 설치와 USB 보드 저장은 PC 또는 크롬북 Chrome에서 진행해야 합니다.

## 지원 블록

- 입력: 조도센서, 토양수분센서, 가변저항, 디지털 터치센서(HIGH=감지), HC-SR04, DHT11/DHT22, GP2Y1010 계열 미세먼지센서
- 출력: 디지털 LED, PWM LED, DC모터 드라이버, Servo, 피에조
- 표시·미디어: I²C LCD 16×2/20×4, 0.96인치 SSD1306 I²C OLED 128×64, NeoPixel(개별 RGB·전체 8색·밝기), DFPlayer Mini
- AI 카메라: HuskyLens I²C 모드 변경, ID 감지, X/Y 중심·너비·높이 읽기
- 통신: USB Serial, HC-05/HC-06 SoftwareSerial Bluetooth
- 코딩: 시작, 계속 실행, 반복, 조건, 연산, 변수, 내 블록, 값 내 블록

## 기본 핀 원칙

- D0·D1: USB Serial용이므로 블록 핀 목록에서 제외
- PWM: D3, D5, D6, D9, D10, D11
- I²C LCD: A4 SDA, A5 SCL
- HuskyLens: 프로토콜을 I²C로 설정하고 SDA A4, SCL A5, VCC 5V, GND에 연결
- 0.96 OLED: A4 SDA, A5 SCL, 기본 주소 0x3C(일부 제품 0x3D), 글자 크기 1배(행 0~7)·2배(행 0~3), 열 0~15
- OLED의 보드 저장·단독 실행 모드는 Nano 메모리 한계 때문에 숫자와 `. - : %` 기호에 최적화했습니다. INO 다운로드 코드는 영문도 출력할 수 있습니다.
- 아날로그 입력: A0~A5
- Bluetooth 기본 핀은 Arduino RX D2, Arduino TX D3이며 모듈 TX → D2, 모듈 RX ← D3로 교차 연결
- Bluetooth와 DFPlayer를 동시에 사용할 때는 서로 다른 RX/TX 핀을 사용
- Servo 라이브러리는 Timer1을 사용하므로 D9·D10 PWM과 동시에 사용할 때 주의

## DFPlayer Mini MP3

- 기본 핀은 Arduino RX D10, Arduino TX D11입니다.
- DFPlayer TX → Arduino D10(RX), DFPlayer RX ← Arduino D11(TX), VCC → 5V, GND → GND로 연결합니다.
- Arduino TX(D11)와 DFPlayer RX 사이에는 1kΩ 직렬 저항을 권장합니다.
- microSD는 32GB 이하 FAT16/FAT32로 포맷하고, 먼저 시험할 파일을 `0001.mp3`로 저장합니다.
- 런타임 1.1.2부터 시작 블록이 DFPlayer를 리셋하고 약 2.2초 동안 microSD 인식을 기다린 뒤 재생합니다.
- `DFPlayer n번 파일 s초 동안 재생` 블록은 지정한 파일을 재생하고 시간이 지나면 자동으로 정지합니다.
- 빠른 테스트 탭의 `초기화 후 재생`으로 배선과 파일을 먼저 확인할 수 있습니다.

## Bluetooth

- HC-05/HC-06을 SoftwareSerial로 시작하고 수신 여부·수신값·n번째 문자·값 비교·줄바꿈 전송·이어 전송 블록을 사용할 수 있습니다.
- HC-06 이름 변경은 일반적으로 다른 장치와 연결되지 않은 상태에서 9600bps로 실행합니다.
- HC-05 이름 변경은 KEY/EN을 활성화한 AT 모드(일반적으로 38400bps)가 필요합니다.
- 이름 변경 방식과 통신 속도는 모듈 펌웨어에 따라 다를 수 있으므로 모듈 설명서도 확인하세요.

## 터치센서

- 기존 `푸시버튼` 블록의 프로젝트 호환 ID를 유지한 채 화면 이름과 동작을 `터치센서`로 변경했습니다.
- 센서 OUT을 선택한 디지털 핀에 연결하며, 읽은 값이 `1(HIGH)`일 때 참입니다.
- 기존 프로젝트를 열어도 블록은 유지되지만 새 동작을 보드에 반영하려면 최신 런타임 1.1.8 설치 후 다시 저장해야 합니다.

## HuskyLens

- ESP32 Boat Studio와 동일하게 물체 추적·물체 인식·색상 인식·선 추적·얼굴 인식·태그 인식·물체 분류 모드를 지원합니다.
- `HuskyLens ID n 보임?` 블록으로 학습한 ID를 조건에 사용할 수 있습니다.
- `HuskyLens ID n의 X 중심/Y 중심/너비/높이` 블록으로 인식 결과를 숫자로 읽습니다.
- UNO·Nano 런타임 1.1.8에는 메모리 사용량을 줄인 HuskyLens I²C 통신 코드와 서보모터 연결 해제 기능이 포함됩니다.

## 모터·입력 블록

- `모터`: 서보 각도, 시간 회전, 연결 해제, DC 모터 켜기·끄기 및 PWM 세기
- `입력`: 조도, 초음파, DHT11/DHT22 온습도, 미세먼지, 토양수분, 푸시 버튼, 택트 스위치

## 회원가입·클라우드 프로젝트

1. Supabase에서 새 프로젝트를 만듭니다.
2. Dashboard의 SQL Editor에서 `supabase/setup.sql`을 실행합니다.
3. Authentication 설정에서 Site URL을 `https://shkim9020.github.io/arduino-studio/`로 지정합니다.
4. 수업 중 다수 학생이 동시에 가입한다면 Confirm email을 끄거나 Custom SMTP를 연결합니다.
5. Connect 화면의 Project URL과 Publishable Key를 `cloud-config.js`에 입력합니다.

클라우드 연결 전에도 기존 로컬 자동저장과 `.omarduino` 파일 저장·열기는 그대로 사용할 수 있습니다. 로그인 후 처음 `현재 프로젝트 저장`을 누르면 이후 변경 내용이 해당 프로젝트에 자동저장됩니다.

## 펌웨어 빌드

`arduino-studio/firmware/onemaker_runtime/onemaker_runtime.ino`를 GitHub Actions에서 UNO용으로 컴파일하여 `arduino-studio/firmware/onemaker_runtime.hex`를 생성합니다. UNO, Nano, Nano 구형 부트로더는 같은 ATmega328P 애플리케이션 HEX를 사용하며 업로더의 통신 속도만 다릅니다.

웹앱 경로: `/arduino-studio/`

## TTP229 터치 피아노 (런타임 1.1.13)

피에조 메뉴의 `피에조 주파수 계속 연주` 블록에는 `터치 피아노 키의 주파수`와 `TTP229 누른 키 번호`가 기본으로 연결되어 있습니다. 이 블록을 `계속 실행` 아래에 놓으면 누르는 동안 연주하고 손을 떼면 정지합니다.

- TTP229 SCL→D2, SDO→D3, 피에조 +→D12, -→GND. 전원은 모듈 정격을 따르고 GND를 공통으로 연결합니다.
- 모듈을 **16키·active-LOW·2선 직렬 모드**로 설정합니다. 처음 읽을 때 약 0.6초 동안 손을 떼세요. 지원 모듈은 1개이며 10ms 간격 읽기와 25ms 입력 안정화를 적용합니다.
- 키 1~5는 도♯·레♯·파♯·솔♯·라♯, 키 6~12는 도·레·미·파·솔·라·시, 키 13~16은 다음 옥타브 도·레·미·파입니다. 여러 키는 작은 번호 하나를 우선하고, 키 0은 무음입니다.
- 높은 음역 C7은 원본 코드 C5 주파수의 4배입니다. 드롭다운에서 원본 C5 음역도 선택할 수 있습니다. 가장 크게 울리는 주파수는 피에조마다 다릅니다.
- 네오픽셀은 기존 메뉴의 시작·전체 색·개별 RGB 블록을 사용합니다. 올려주신 배선은 DIN D11, LED 4개이며 별도 5V 전원과 공통 GND를 사용합니다.
- 같은 반복에서 여러 조건을 검사할 때는 `누른 키 번호`를 변수에 한 번 저장해 사용하세요. USB 없이 실행하려면 블록을 보드에 저장하세요.
- **① 런타임 설치에서 1.1.13을 한 번 설치해야** 새 터치키 블록의 USB 실시간 실행·보드 저장 실행을 사용할 수 있습니다. INO 내보내기는 TTP229 읽기 코드를 포함하므로 TTP229 외부 라이브러리가 필요 없습니다. 네오픽셀은 기존 Adafruit NeoPixel 라이브러리로 생성됩니다.

### 실행 멈추기

제어의 `실행 멈추기` 블록을 계속 실행 또는 조건문 안의 마지막 위치에 놓으면, 해당 위치에서 이후 코딩과 다음 반복을 멈춥니다. 시작하면·내 블록 안에서도 전체 실행을 멈춥니다. 출력은 마지막 상태를 유지하므로 DC모터·부저 등을 끄려면 해당 정지 블록을 앞에 놓으세요. 다시 실행하거나 보드를 재시작하면 처음부터 실행합니다. 기존 1.1.14 런타임을 그대로 사용하며 USB/AI 실행·보드 저장·Arduino C++ 생성에 적용됩니다.


## Arduino Mega 2560

- 보드에서 **Arduino Mega 2560**를 선택하고 PC의 Chrome 또는 Edge에서 **① 런타임 설치 → Mega 2560에 1.2.0 설치**를 누릅니다.
- **② USB 연결 → ③ 보드에 저장·실행**으로 블록 프로그램을 저장합니다. Mega 저장 공간은 4,087바이트이며 변수 상한은 8개입니다.
- 네오픽셀 메뉴의 **Mega 네오픽셀 채널** 블록으로 채널 1~7을 따로 시작·설정·소등할 수 있습니다. 채널 번호와 데이터 핀은 별개입니다.
- Mega에서 DFPlayer에 하드웨어 Serial1을 쓰려면 MP3 시작 블록에서 Arduino RX를 D19, TX를 D18로 지정하세요.
- Mega 텍스트 컴파일은 Arduino CLI 브리지를 사용합니다. 전용 USB 업로더는 업로드 대상의 ATmega2560 서명과 기록한 플래시를 확인합니다.
- 실드의 Wi-Fi 및 Bluetooth 원격 제어는 이 릴리스에서 사용하지 않습니다. 확장 시 실물 점퍼와 모듈을 확인한 뒤 Serial2·Serial3으로 분리합니다.
