import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { File, Paths } from "expo-file-system";
import { Accelerometer, Gyroscope } from "expo-sensors";
import * as Sharing from "expo-sharing";
import { SafeAreaView } from "react-native-safe-area-context";

type SensorType = "accelerometer" | "gyroscope";

type SensorSample = {
  timestamp: number;
  sensor: SensorType;
  x: number;
  y: number;
  z: number;
};

type Vector3 = {
  x: number;
  y: number;
  z: number;
};

// Start with 10 ms = requested 100 Hz.
// Later we will try 5 ms and compare stability.
const SENSOR_INTERVAL_MS = 10;

// Sampling rate is calculated from approximately the last 1 second.
const RATE_WINDOW_SECONDS = 1;

function pushRateTimestamp(buffer: number[], timestamp: number) {
  buffer.push(timestamp);

  const cutoff = timestamp - RATE_WINDOW_SECONDS;

  while (buffer.length > 0 && buffer[0] < cutoff) {
    buffer.shift();
  }
}

function calculateRate(timestamps: number[]) {
  if (timestamps.length < 2) {
    return 0;
  }

  const first = timestamps[0];
  const last = timestamps[timestamps.length - 1];

  const duration = last - first;

  if (duration <= 0) {
    return 0;
  }

  return (timestamps.length - 1) / duration;
}

export default function Index() {
  // ----------------------------
  // React UI state
  // ----------------------------

  const [isRecording, setIsRecording] = useState(false);

  const [accelRate, setAccelRate] = useState(0);
  const [gyroRate, setGyroRate] = useState(0);

  const [latestAccel, setLatestAccel] = useState<Vector3>({
    x: 0,
    y: 0,
    z: 0,
  });

  const [latestGyro, setLatestGyro] = useState<Vector3>({
    x: 0,
    y: 0,
    z: 0,
  });

  const [accelCount, setAccelCount] = useState(0);
  const [gyroCount, setGyroCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  const [lastFileUri, setLastFileUri] = useState<string | null>(null);
  const [lastFileName, setLastFileName] = useState<string | null>(null);

  const [stopReason, setStopReason] = useState<string>("Not started");

  // ----------------------------
  // High-frequency data refs
  // ----------------------------

  // We deliberately use refs instead of React state for every sensor sample.
  // Updating React state 200+ times per second would cause unnecessary renders.

  const samplesRef = useRef<SensorSample[]>([]);

  const accelTimestampsRef = useRef<number[]>([]);
  const gyroTimestampsRef = useRef<number[]>([]);

  const accelCountRef = useRef(0);
  const gyroCountRef = useRef(0);
  const totalCountRef = useRef(0);

  const latestAccelRef = useRef<Vector3>({
    x: 0,
    y: 0,
    z: 0,
  });

  const latestGyroRef = useRef<Vector3>({
    x: 0,
    y: 0,
    z: 0,
  });

  const isRecordingRef = useRef(false);

  const accelSubscriptionRef = useRef<ReturnType<
    typeof Accelerometer.addListener
  > | null>(null);

  const gyroSubscriptionRef = useRef<ReturnType<
    typeof Gyroscope.addListener
  > | null>(null);

  // ----------------------------
  // Save CSV
  // ----------------------------

  function saveCsv(): string | null {
    const samples = samplesRef.current;

    if (samples.length === 0) {
      return null;
    }

    const header = "timestamp_s,sensor,x,y,z";

    const rows = samples.map((sample) => {
      return [
        sample.timestamp.toFixed(9),
        sample.sensor,
        sample.x.toFixed(9),
        sample.y.toFixed(9),
        sample.z.toFixed(9),
      ].join(",");
    });

    const csv = `${header}\n${rows.join("\n")}\n`;

    // Example:
    // sensor-2026-08-24T05-32-10-123Z.csv
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const fileName = `sensor-${timestamp}.csv`;

    const file = new File(Paths.document, fileName);

    file.create();
    file.write(csv);

    setLastFileUri(file.uri);
    setLastFileName(fileName);

    return file.uri;
  }

  // ----------------------------
  // Stop recording
  // ----------------------------

  function stopRecording(reason = "Stopped by user") {
    if (!isRecordingRef.current) {
      return;
    }

    // Stop sensor listeners first.
    accelSubscriptionRef.current?.remove();
    gyroSubscriptionRef.current?.remove();

    accelSubscriptionRef.current = null;
    gyroSubscriptionRef.current = null;

    isRecordingRef.current = false;
    setIsRecording(false);

    // Make sure the final UI numbers are up to date.
    setAccelRate(calculateRate(accelTimestampsRef.current));
    setGyroRate(calculateRate(gyroTimestampsRef.current));

    setAccelCount(accelCountRef.current);
    setGyroCount(gyroCountRef.current);
    setTotalCount(totalCountRef.current);

    // Save all recorded samples to CSV.
    saveCsv();

    setStopReason(reason);
  }

  // ----------------------------
  // Start recording
  // ----------------------------

  async function startRecording() {
    if (isRecordingRef.current) {
      return;
    }

    try {
      // Check hardware availability.
      const [accelAvailable, gyroAvailable] = await Promise.all([
        Accelerometer.isAvailableAsync(),
        Gyroscope.isAvailableAsync(),
      ]);

      if (!accelAvailable || !gyroAvailable) {
        Alert.alert(
          "Sensor unavailable",
          "This device does not provide the required accelerometer and gyroscope.",
        );
        return;
      }

      // Request motion sensor permission.
      const [accelPermission, gyroPermission] = await Promise.all([
        Accelerometer.requestPermissionsAsync(),
        Gyroscope.requestPermissionsAsync(),
      ]);

      if (!accelPermission.granted || !gyroPermission.granted) {
        Alert.alert(
          "Permission required",
          "Motion sensor permission is required to record data.",
        );
        return;
      }

      // Reset previous recording.
      samplesRef.current = [];

      accelTimestampsRef.current = [];
      gyroTimestampsRef.current = [];

      accelCountRef.current = 0;
      gyroCountRef.current = 0;
      totalCountRef.current = 0;

      setAccelRate(0);
      setGyroRate(0);

      setAccelCount(0);
      setGyroCount(0);
      setTotalCount(0);

      setLastFileUri(null);
      setLastFileName(null);

      setStopReason("Recording");

      // Ask both sensors for 10 ms updates = target 100 Hz.
      Accelerometer.setUpdateInterval(SENSOR_INTERVAL_MS);
      Gyroscope.setUpdateInterval(SENSOR_INTERVAL_MS);

      isRecordingRef.current = true;
      setIsRecording(true);

      // Accelerometer listener
      accelSubscriptionRef.current = Accelerometer.addListener(
        ({ timestamp, x, y, z }) => {
          if (!isRecordingRef.current) {
            return;
          }

          latestAccelRef.current = {
            x,
            y,
            z,
          };

          samplesRef.current.push({
            timestamp,
            sensor: "accelerometer",
            x,
            y,
            z,
          });

          accelCountRef.current += 1;
          totalCountRef.current += 1;

          pushRateTimestamp(accelTimestampsRef.current, timestamp);
        },
      );

      // Gyroscope listener
      gyroSubscriptionRef.current = Gyroscope.addListener(
        ({ timestamp, x, y, z }) => {
          if (!isRecordingRef.current) {
            return;
          }

          latestGyroRef.current = {
            x,
            y,
            z,
          };

          samplesRef.current.push({
            timestamp,
            sensor: "gyroscope",
            x,
            y,
            z,
          });

          gyroCountRef.current += 1;
          totalCountRef.current += 1;

          pushRateTimestamp(gyroTimestampsRef.current, timestamp);
        },
      );
    } catch (error) {
      console.error(error);

      accelSubscriptionRef.current?.remove();
      gyroSubscriptionRef.current?.remove();

      isRecordingRef.current = false;
      setIsRecording(false);

      Alert.alert("Error", "Could not start sensor recording.");
    }
  }

  // ----------------------------
  // Export CSV
  // ----------------------------

  async function exportCsv() {
    if (!lastFileUri) {
      Alert.alert("No CSV file", "Record some sensor data first.");
      return;
    }

    const available = await Sharing.isAvailableAsync();

    if (!available) {
      Alert.alert(
        "Sharing unavailable",
        "File sharing is not available on this device.",
      );
      return;
    }

    await Sharing.shareAsync(lastFileUri);
  }

  // ----------------------------
  // Update UI twice per second
  // ----------------------------

  useEffect(() => {
    const timer = setInterval(() => {
      if (!isRecordingRef.current) {
        return;
      }

      setAccelRate(calculateRate(accelTimestampsRef.current));
      setGyroRate(calculateRate(gyroTimestampsRef.current));

      setAccelCount(accelCountRef.current);
      setGyroCount(gyroCountRef.current);
      setTotalCount(totalCountRef.current);

      // Update the visible XYZ values only twice per second.
      // Sensor samples themselves are still recorded at ~100 Hz.
      setLatestAccel({ ...latestAccelRef.current });
      setLatestGyro({ ...latestGyroRef.current });
    }, 500);

    return () => clearInterval(timer);
  }, []);

  // ----------------------------
  // Background / screen lock
  // ----------------------------

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      // Our design decision:
      // high-rate recording only occurs while the app is active.
      if (nextState !== "active" && isRecordingRef.current) {
        stopRecording("Stopped automatically when app left foreground");
      }
    });

    return () => {
      subscription.remove();

      accelSubscriptionRef.current?.remove();
      gyroSubscriptionRef.current?.remove();
    };
  }, []);

  const requestedHz = 1000 / SENSOR_INTERVAL_MS;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Sensor Logger</Text>

        <View style={styles.statusCard}>
          <Text style={styles.label}>Status</Text>

          <Text
            style={[
              styles.status,
              isRecording ? styles.recording : styles.notRecording,
            ]}
          >
            {isRecording ? "● Recording" : "Stopped"}
          </Text>

          <Text style={styles.smallText}>
            Requested rate: {requestedHz.toFixed(0)} Hz / sensor
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sensorTitle}>Accelerometer</Text>

          <Text style={styles.rate}>{accelRate.toFixed(1)} Hz</Text>

          <Text style={styles.smallText}>Samples: {accelCount}</Text>

          <View style={styles.valuesRow}>
            <Text style={styles.axisValue}>X {latestAccel.x.toFixed(3)}</Text>

            <Text style={styles.axisValue}>Y {latestAccel.y.toFixed(3)}</Text>

            <Text style={styles.axisValue}>Z {latestAccel.z.toFixed(3)}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sensorTitle}>Gyroscope</Text>

          <Text style={styles.rate}>{gyroRate.toFixed(1)} Hz</Text>

          <Text style={styles.smallText}>Samples: {gyroCount}</Text>

          <View style={styles.valuesRow}>
            <Text style={styles.axisValue}>X {latestGyro.x.toFixed(3)}</Text>

            <Text style={styles.axisValue}>Y {latestGyro.y.toFixed(3)}</Text>

            <Text style={styles.axisValue}>Z {latestGyro.z.toFixed(3)}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sensorTitle}>Total Samples</Text>

          <Text style={styles.total}>{totalCount}</Text>
        </View>

        <Pressable
          style={[
            styles.button,
            styles.startButton,
            isRecording && styles.disabledButton,
          ]}
          disabled={isRecording}
          onPress={startRecording}
        >
          <Text style={styles.buttonText}>Start Recording</Text>
        </Pressable>

        <Pressable
          style={[
            styles.button,
            styles.stopButton,
            !isRecording && styles.disabledButton,
          ]}
          disabled={!isRecording}
          onPress={() => stopRecording()}
        >
          <Text style={styles.buttonText}>Stop Recording</Text>
        </Pressable>

        <Pressable
          style={[
            styles.button,
            styles.exportButton,
            (!lastFileUri || isRecording) && styles.disabledButton,
          ]}
          disabled={!lastFileUri || isRecording}
          onPress={exportCsv}
        >
          <Text style={styles.buttonText}>Export CSV</Text>
        </Pressable>

        {lastFileName && (
          <Text style={styles.fileText}>Saved: {lastFileName}</Text>
        )}

        <Text style={styles.reasonText}>{stopReason}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f5f5f7",
  },

  container: {
    paddingHorizontal: 20,
    paddingBottom: 30,
  },

  title: {
    fontSize: 30,
    fontWeight: "700",
    marginTop: 20,
    marginBottom: 20,
  },

  statusCard: {
    backgroundColor: "white",
    padding: 18,
    borderRadius: 14,
    marginBottom: 14,
  },

  card: {
    backgroundColor: "white",
    padding: 18,
    borderRadius: 14,
    marginBottom: 14,
  },

  label: {
    fontSize: 14,
    color: "#666",
  },

  status: {
    fontSize: 22,
    fontWeight: "600",
    marginVertical: 6,
  },

  recording: {
    color: "#d32f2f",
  },

  notRecording: {
    color: "#555",
  },

  sensorTitle: {
    fontSize: 18,
    fontWeight: "600",
  },

  rate: {
    fontSize: 30,
    fontWeight: "700",
    marginTop: 6,
  },

  total: {
    fontSize: 32,
    fontWeight: "700",
    marginTop: 6,
  },

  smallText: {
    marginTop: 6,
    fontSize: 14,
    color: "#666",
  },
  valuesRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 14,
  },

  axisValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#444",
  },

  button: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 10,
  },

  startButton: {
    backgroundColor: "#1976d2",
  },

  stopButton: {
    backgroundColor: "#d32f2f",
  },

  exportButton: {
    backgroundColor: "#333",
  },

  disabledButton: {
    opacity: 0.35,
  },

  buttonText: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },

  fileText: {
    marginTop: 10,
    fontSize: 12,
    color: "#555",
    textAlign: "center",
  },

  reasonText: {
    marginTop: 5,
    fontSize: 12,
    color: "#777",
    textAlign: "center",
  },
});
