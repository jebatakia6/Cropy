#include <WiFi.h>

const char* ssid     = "Creative Dept.";
const char* password = "thinkcreative@diit";
const char* host     = "192.168.1.11";
const int   port     = 5000;

#define SOIL_PIN 34
#define LED_PIN  2

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  Serial.println("\n🌱 CROPY LEAN FIRMWARE STARTING");
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  int retries = 0;
  while (WiFi.status() != WL_CONNECTED && retries < 25) {
    delay(500);
    Serial.print(".");
    retries++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] CONNECTED! IP: " + WiFi.localIP().toString());
  }
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    long sum = 0;
    for (int i = 0; i < 10; i++) { sum += analogRead(SOIL_PIN); delay(10); }
    int raw = sum / 10;
    float moisture = map(raw, 3300, 1400, 0, 100);
    moisture = constrain(moisture, 0.0, 100.0);

    WiFiClient client;
    if (client.connect(host, port)) {
      String json = "{\"moisture\":" + String(moisture, 1) + ",\"ph\":6.5,\"temp\":26.5}";
      client.println("POST /api/sensors/iot-wifi HTTP/1.1");
      client.println("Host: " + String(host) + ":" + String(port));
      client.println("Content-Type: application/json");
      client.println("Content-Length: " + String(json.length()));
      client.println("Connection: close");
      client.println();
      client.println(json);

      Serial.println("[HTTP] Sent: " + json);
      digitalWrite(LED_PIN, HIGH);
      delay(80);
      digitalWrite(LED_PIN, LOW);
    } else {
      Serial.println("[HTTP] Connection failed to host " + String(host));
    }
    client.stop();
  } else {
    WiFi.reconnect();
  }
  delay(3000);
}
