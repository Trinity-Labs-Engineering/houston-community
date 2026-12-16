# Houston licence and acknowledgements

[Community code licence and earlier grants](COMMUNITY.md)

## Existing Terms and Credits

Nathan Mabey, Harry Brenton and Joel Sharp hold the copyright identified in Houston’s original notice. It grants GPL-2.0-or-later for Houston code, also includes GPLv3-or-later boilerplate, and preserves file-specific terms. [Original notice and GPL texts](../DOCS/COPYING)

Guitarix supplies the effects engine. Houston credits Hermann Meyer, James Warden, Andreas Degert, Pete Shorthose, Julius O. Smith, Albert Graef and Yann Orlary. Guitarix records the authors and licences of the individual Faust effects. [Guitarix sources](https://github.com/brummer10/guitarix) · [Artemis DSP credits](https://github.com/Trinity-Labs-Engineering/artemis-os-community/blob/dev/COPYING/acknowledgements.md)

The native tuner implements YIN by Alain de Cheveigné and Hideki Kawahara. The tuner and meter use JUCE, JACK and Yuji Hirose’s cpp-httplib. Houston also runs Groovebox’s recorder8 and the Waveforms Spectrum and Compressor services. The shipped executables need corresponding source for the build actually distributed. [Tuner credits](../plugins/yin-tuner/COPYING/README.md) · [Meter credits](../plugins/meter/COPYING/README.md)

Joel Sharp started the interface in Figma Make. Its design credits shadcn/ui (MIT) and Unsplash photographs. The artwork repository records how the pedal and amp assemblies were made. Redistribution of the photographs, marks and derived artwork needs asset-specific evidence. [Original design credits](../ui/src/Attributions.md) · [Artwork provenance](../ui/src/assets/artemis-ui-assets/README.md)

Houston uses the Artemis firmware ACP bridge, pySerial, OpenMIDI’s contributor-built device dictionary (Apache-2.0), JACK, libsndfile and Chromium. The device image supplies the system libraries. Model downloads and impulse responses have individual authors and terms. [Initialisation script](../bin/init.sh) · [OpenMIDI](https://github.com/Morningstar-Engineering/openmidi)

## Web interface

The UI uses React, Lucide icons and the shared Artemis on-screen keyboard. It also uses the shared Waveforms components. Creato Display Black is by Anugrah Pasau, with “Creato Display” reserved under the SIL Open Font License 1.1. Vite copies the font and runtime package notices into the production UI. The lockfile also identifies development tools. [UI notices](../ui/public/THIRD-PARTY-NOTICES.txt) · [Dependency versions](../ui/package-lock.json)
