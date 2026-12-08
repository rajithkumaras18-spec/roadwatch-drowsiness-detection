# Roadwatch – driver drowsiness monitor (software)

Signals: eye closure (EAR, calibrated per driver, so spectacles work), yawning (mouth opening + jaw drop held ~1.2 s),
head nod/tilt, and PERCLOS over 60 s. They combine into a 0-100 score. Eyes closed ≥2 s (blinks, under 0.5 s, are never scored), a sustained head drop,
or score ≥70 raises the alarm (sound, vibration, red screen). Thresholds are in `CFG` at the top of `app.js`.

## Run
    python3 server.py                      # http://localhost:8080 (camera works on localhost)
Phone on the same Wi-Fi needs HTTPS: `mkcert -install && mkcert <your-pc-ip>` then
    python3 server.py --host 0.0.0.0 --cert <ip>.pem --key <ip>-key.pem
or deploy the folder to Netlify / Cloudflare Pages (`_headers` applies the same security headers).

## Privacy and security
No network calls (CSP `connect-src 'self'`), model bundled in `vendor/`, no inline scripts/styles, no storage, no logs,
camera released on Stop (note: MediaPipe's engine needs `'unsafe-eval'` in the CSP; this is acceptable here because the page has no inline scripts, no user-supplied HTML and `connect-src 'self'`), not embeddable in other sites, microphone/location blocked by Permissions-Policy.

## Moving to the hardware camera
`measure()` and `update()` only need 478 FaceMesh landmarks + frame size. For the ESP32/IR camera, send frames to a
device-side Python (OpenCV + MediaPipe) and port `measure/update`, or stream landmarks to this page over Web Bluetooth/Serial
(then relax `Permissions-Policy` for that feature only). IR frames also solve the sunglasses limitation.

## Tuning / limits
Test in your own car at night, with spectacles, and tune `earRatio`, `marYawn`, `pitchDev`. This is a driver aid, not a
safety-certified device: sunglasses hide the eyes (use the sunglasses toggle), and it cannot replace rest.

## Accuracy notes
3D landmarks for EAR/MAR (less distortion when the head turns); per-driver calibration using the open-eye 80th percentile;
smoothing + hysteresis on eye state; baseline follows slow drift; head turn >35° pauses eye/yawn rules and counts as
"looking away"; head pitch/roll measured in degrees; Sensitivity setting (Low/Normal/High). Verified to run end to end on a
test face video; tune on real drivers (day, night, spectacles) before claiming accuracy figures.
