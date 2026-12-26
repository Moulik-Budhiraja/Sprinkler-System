# Smart Irrigation Controller

![Sprinklers](/Assets/Images/lawn.jpg)

## Introduction

This irrigation controller allows you to remotely control, schedule, and monitor your irrigation system. It is designed to be used with a ESP32 and a 8 channel relay board. If you want to use the web interface, you will also need a device to host its docker image.

## Features

- Queue quick tasks for immediate execution
- Manage currently running tasks
- Schedule tasks to run on specific days and times of the week
  - Schedules can be a sequence of tasks, a single task with multiple zones, or a combination of both
- Monitor the status of your irrigation system
- View the history of past tasks
- See and pick zones on a 3D yard, lit for the time of day, with the water running where it is on

## Hardware

- ESP32
- 8 channel relay board
- 24VAC transformer
- 24VAC solenoid valves
- 3 x buttons
- 3 x 10k ohm resistors
- Connecting wires
- Large breadboard/protoboard

## Deployment

### Web Interface

```bash
# Clone the repository
git clone https://github.com/Moulik-Budhiraja/Sprinkler-System

# Change directory
cd Sprinkler-System/server

# Deploy the stack
docker-compose up -d
```

Open the page and use Arrange to drag each zone to where its sprinkler is.

The yard shows a plain house. To show your own, put a `house.js` in a `house` folder next to `data.json`. It should export `makeWorld(renderer, base)` and return the same things as [sample.js](server/public/scripts/yard/sample.js). Images and other files can go in the same folder.

If your model loads a mesh from `yard.gz`, the page starts fetching it alongside the scripts. Models that load different lighting for each time of day can provide `prepareDaylight()`. The app calls it when showing schedules or the editor, so the model can fetch those previews on demand.

### ESP32

1. Wire the relay board to the ESP32 as defined by the pin-outs in `microcontroller/microcontroller.ino`
1. Change the respective variables inside `microcontroller/microcontroller.ino` to your wifi credentials and the IP address of the web interface
1. Flash the ESP32 with the code in the `microcontroller` directory
1. Plug in your microcontroller and you're good to go!

## Screenshots

<p float="left">
  <img src="/Assets/Images/esp32.png" alt="ESP32" width="600" />
  <img src="/Assets/Images/web-interface.png" alt="Web Interface" width="200" />
</p>

## Authors

- [@Moulik-Budhiraja](https://github.com/Moulik-Budhiraja)
