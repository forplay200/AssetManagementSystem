# GLB, TGA and Ogg Vorbis assets

GLB, TGA and Ogg Vorbis are available in Upload, asset details, Search type filters and replacement uploads. The original file remains available through the authorized download action. The Versions tab uses the same protected preview for historical files.

| Format | Accepted inputs | Preview and analysis |
| --- | --- | --- |
| GLB | Self-contained glTF 2.0 with triangle meshes and embedded PNG/JPEG | Three.js materials and geometry, clip selection and playback, and CLIP suggestions from static geometry |
| TGA | Uncompressed or RLE 8-bit grayscale, 24-bit RGB or 32-bit RGBA | PNG preview and WebP thumbnail generated on request, plus CLIP suggestions for color or unspecified textures |
| OGG | Ogg Vorbis with one mono or stereo audio stream | Native browser playback, technical information, YAMNet suggestions and conditional speech transcription |

GLB and FBX use the same animation controls. Clips start paused. The viewer supports play, pause, loop and reset. File-provided clip names appear as animation names. GLB geometry counts include each primitive instance in the default scene. Indexed primitives count their position entries and use their indices to count triangles. Models that need skin or morph deformation can be viewed in the browser. Static CLIP rendering reports suggestions unavailable for those models.

TGA can be attached to OBJ and FBX packages. The package download includes the source TGA. Select Normal, Roughness, Metallic or Mask for a standalone technical texture to skip semantic tagging. Color and Unspecified use CLIP with a fixed background for transparent areas.

For MP3, WAV and OGG, choose **Auto**, **Speech / Mixed**, or **Music / Sound effects**. The selection defaults to Auto, including legacy audio assets. The AI enrichment panel lets eligible editors change it and run analysis again. YAMNet runs independently of transcription. Auto and Speech / Mixed combine WebRTC voice activity detection with Whisper segment confidence checks. Music / Sound effects skips transcription. Speech that passes those checks can produce transcript keywords. A new result replaces prior generated audio text and keeps accepted repository tags. Candidate sound labels enter the existing individual review flow.

## Limits

- Main files have a 50 MiB limit. OGG Opus, Speex, Theora and multichannel OGG are outside this version's support. Audio uploads require 8–96 kHz mono or stereo. MP3 cover art is allowed.
- Set `AUDIO_MAX_SECONDS` in both backend and worker. The default is 600 seconds and the maximum configurable value is 1800 seconds. The worker decodes to 16 kHz mono signed 16-bit PCM with a 45-second decode timeout. `AUDIO_MIN_VOICED_MS` defaults to 450 ms. The worker can set `AUDIO_VAD_MODE` to a WebRTC aggressiveness value from 0 to 3. The default is 3 in Auto and 2 in Speech / Mixed. Transcript storage is limited to 24,000 characters.
- GLB validation has a 15-second deadline, a 4 MiB JSON chunk limit, and a 96 MiB estimated decoded accessor limit. The default scene is limited to 500,000 vertices, one million triangles, 1,024 primitive instances and 128 node levels. There can be up to 2,048 nodes, 512 mesh primitives, 32 textures and 64 animation clips. The allowed extension list is in the GLB validator. External URIs, Draco, Meshopt, KTX2 and undeclared extensions outside that list are outside the supported range.
- Each image is limited to 16,777,216 pixels. Embedded GLB textures and OBJ/FBX model-package textures each have an aggregate 67,108,864-pixel budget per asset. OBJ/FBX companion textures remain limited to 10 MiB each.
- The AI image installs the pinned WebRTC VAD wheel from `ai-service/requirements-audio.txt`. The backend uses Khronos glTF Validator and the FFmpeg tools already installed in its image. The existing CLIP, Whisper, KeyBERT and YAMNet models are reused.

## Verification

The isolated Docker checks used generated fixtures on 2026-11-12.

- FFmpeg produced mono and stereo Vorbis files. Both passed validation and a generated Opus file was rejected. Chromium loaded the Vorbis duration on the current file and on a historical version at a 390 × 844 viewport. Physical mobile devices remain to be checked.
- TGA fixtures covered 8-bit grayscale, 24-bit RGB and 32-bit RLE RGBA. The byte-level checks covered both origin axes, transparency, truncated packets and the pixel limit. A Blender-generated TGA was bound to an FBX and a generated OBJ. The collaborator preview returned PNG and the owner's resource request returned the original TGA bytes.
- A generated textured GLB used two instances of one mesh and a node animation. Blender generated an FBX and a GLB with a single-bone skin and two clips. Chromium rendered both models and exposed the clip selection and playback controls. The skinned GLB reported static CLIP suggestions unavailable. The unskinned GLB completed static CLIP inference.
- The worker container ran YAMNet on a generated Vorbis tone, Whisper and KeyBERT on a generated speech WAV, and CLIP on a generated RGB image. Worker tests covered silence, the explicit music setting and preserving classification results after a transcription error.
- The isolated application verified all three Search type filters, original downloads, collaborator download denial, history preview, and rejection of a callback after its source file changed. A sound suggestion became searchable as a repository tag after it was accepted.

## References

- [Khronos glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)
- [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html)
- [WebRTC VAD Python wheels](https://pypi.org/project/webrtcvad-wheels/2.0.14/)
