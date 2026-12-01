
import subprocess
import re
import json

EC2_USER = "ubuntu"
EC2_HOST = "13.207.220.158"
SSH_KEY = r"C:\Users\hp\Downloads\people-counting-key.pem"

command = [
    "ssh",
    "-i", SSH_KEY,
    "-o", "ServerAliveInterval=30",
    f"{EC2_USER}@{EC2_HOST}",
    "sudo journalctl -u people-counting.service -f -n 0 -o cat"
]

print("=" * 55)
print("          VS125 LIVE PAYLOAD MONITOR")
print("=" * 55)
print("Connecting to EC2...")
print("Waiting for VS125 requests...\n")

try:
    process = subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=None,
        text=True,
        bufsize=1
    )

    payload_lines = []
    capturing = False

    for line in process.stdout:
        line = line.rstrip()

        if "VS125 incoming payload:" in line:
            capturing = True
            payload_lines = []

            first_part = line.split("VS125 incoming payload:", 1)[1].strip()

            if first_part:
                payload_lines.append(first_part)

            continue

        if capturing:
            payload_lines.append(line)

            if line.strip() == "}":
                raw_json = "\n".join(payload_lines)

                print("\n" + "=" * 55)
                print("          NEW VS125 REQUEST")
                print("=" * 55)

                try:
                    data = json.loads(raw_json)
                    print(json.dumps(data, indent=4))

                    # Optional: display gender if present
                    if "male" in data or "female" in data:
                        print("\n--- GENDER COUNTS ---")
                        print("Male:", data.get("male", 0))
                        print("Female:", data.get("female", 0))

                except json.JSONDecodeError:
                    print(raw_json)

                print("=" * 55 + "\n")
                capturing = False

except KeyboardInterrupt:
    print("\nMonitor stopped.")

finally:
    if 'process' in locals():
        process.terminate()
