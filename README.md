# Sensor Logger

A minimal React Native + Expo + TypeScript app for high-frequency accelerometer and gyroscope logging on iOS.

Tested on an **iPhone 15 Pro**.

## Features

- Accelerometer and gyroscope collection
- ~100 Hz measured sampling rate per sensor
- Sensor timestamp attached to every sample
- Live measured sampling rate
- Live per-sensor and total sample counts
- Live X/Y/Z values
- CSV recording and export
- Automatic stop and save when the app leaves the foreground

## Setup

Install dependencies:

```bash
npm install
```

Start the Expo development server:

```bash
npx expo start
```

Open the project on a physical iPhone using Expo Go.

## Sampling Rate

The final configuration requests sensor updates every 10 ms:

```text
1000 / 10 = 100 Hz
```

The actual sampling rate is calculated from recent sensor timestamps:

```text
rate = (sample count - 1) / (last timestamp - first timestamp)
```

On an iPhone 15 Pro, both the accelerometer and gyroscope measured approximately **100.5 Hz**.

I also tested 5 ms and 2 ms intervals, corresponding to requested sampling rates of 200 Hz and 500 Hz, respectively. However, the measured rate remained approximately 100.5 Hz in both cases. Therefore, 10 ms is used as the final stable configuration.

## Performance Design

Sensor callbacks run at approximately 100 Hz per sensor.

High-frequency sensor data is stored using React `useRef` values instead of updating React state for every sample. The UI is refreshed every 500 ms to display:

- measured sampling rates
- sample counts
- latest X/Y/Z values

This keeps UI rendering separate from sensor acquisition while still recording every received sample.

## Timestamping

Each sample uses the timestamp provided by the sensor API rather than `Date.now()`.

This better represents when the sensor measurement occurred instead of when the JavaScript callback was processed.

## GPS / UTC Alignment

Sensor timestamps and GPS/UTC timestamps may use different clocks.

To align them, I would capture a synchronization point containing both a sensor timestamp and its corresponding UTC timestamp:

```text
offset = UTC_time - sensor_time
UTC_sample_time = sensor_timestamp + offset
```

For longer recordings, multiple synchronization points could be used to account for clock drift.

## CSV Format

Each sensor event is stored as a separate row:

```csv
timestamp_s,sensor,x,y,z
458391.212230542,gyroscope,0.006070143,0.073770896,-0.079188563
458391.212230542,accelerometer,-0.119216919,-0.496017456,-0.852355957
```

Units:

- Accelerometer: `g`
- Gyroscope: `rad/s`
- Timestamp: seconds

## File Export

Samples are buffered in memory while recording.

When recording stops, the app writes them to a timestamped CSV file. The **Export CSV** button opens the native iOS share sheet so the file can be saved to Files, AirDropped, emailed, or shared through another app.

## Background / Screen Lock Behavior

For this prototype, recording is supported only while the app is active in the foreground.

If the user switches apps, returns to the home screen, or locks the phone, the app automatically stops recording and saves the collected data to CSV.

I chose this behavior because iOS may suspend background execution, making continuous high-frequency collection through the current Expo/React Native implementation unreliable.

For a production roadway-safety application, I would consider moving sensor acquisition and buffering into a native Swift/Core Motion module and implementing an appropriate iOS background strategy.

## Known Limitations

- Tested only on an iPhone 15 Pro
- Expo Sensors remained at ~100.5 Hz even when 200 Hz was requested
- Background recording is not implemented
- Samples are buffered in memory until recording stops
- Tested through Expo Go rather than a standalone production build

## Future Improvements

- Native Swift/Core Motion sensor module
- Higher-rate native sampling tests
- Incremental writes to disk for long recordings
- GPS collection and UTC synchronization
- Background recording where supported by iOS
- IMU/GPS/camera timestamp synchronization

## Demo

The submitted screen recording demonstrates:

- starting recording
- live measured sampling rates
- live sample counts
- live X/Y/Z values
- user switches apps
- user switches back
- starting recording
- stopping recording
- CSV generation
- CSV export through the iOS share sheet
