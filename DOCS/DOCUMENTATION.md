# To be written anew from the old Main branch one - all the way back in version 0.6 below:

# Houston Armstrong Documentation

# Holistic Overview
The structure of this app consists of:
- React UI Layer (project)
- Web Runtime (conv/web_runtime)
- Python / QML Deployment Layer (conv)
- Python Backend (models, pytarix, preset.py, ui_state.py)
- Shell launch scripts (bin, main.sh)

A summary of component files, their sizes, and import status is given in file_summary.txt. An import graph is also included
(accurate as of 13/03/2026)

# React UI Layer
Documentation for this can be found in project/DOCUMENTATION.md 

# Web Runtime
Documentation for this can be found in web/DOCUMENTATION.md 

# Python / QML Deployment Layer
1. preset.py
A class for handling system wide Presets within Houston. Has the capability to:
- Construct a Virtual Stack (pytarix) instance from file (i.e. digital fx recall)
- Save a Virtual Stack to file
The rest of its members are for future functionality dependant on the firmware, since this version (0.3) is pre-hardware

2. ui_state.py
A class for handling the entire state of the UI. Supports:
- Saving and Loading an entire UI state to and from a path
- Handling the cashing of presets for better performance
- Loading presets and setlists into the UI

# Models
Documentation for files in this layer can be found in models/DOCUMENTATION.md 

# Pytarix
Documentation for files in this layer can be found in pytarix/DOCUMENTATION.md 

# Python Backend
Documentation for this can be found in project/DOCUMENTATION.md

# Shell / Powershell Scripts
Documentation for these can be found in bin/DOCUMENTATION.md

# User data
This is stored in a local folder called data - (in the .gitignore, generated on saving anything)

The only things stored are Presets, Songs, and Setlists created by the User. We don't handle the storing of any WiFi credentials, or any other sensitive data, as this is handled for us by our target platform

MIDI receive mappings are generated per user at `data/midi/map.md`. The file is
channel-less and uses `n: Label` for Program Change messages and `n,m: Label`
for Control Change messages. Houston refreshes it when the relevant local data
is saved; backend clients can also call `midi.map.get` to regenerate and read
the enriched mapping metadata.
