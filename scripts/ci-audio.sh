#!/usr/bin/env bash
set -euo pipefail

# Firefox needs an audio device to advance the Web Audio clock on headless Linux.
sudo apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=audio_bands rate=48000
pactl set-default-sink audio_bands
pactl list short sinks
