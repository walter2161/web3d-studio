# Architecture

- Keep scripting commands, validation, geometry operations, runner and docs in `src/terminal`; this isolates automation from the legacy editor.
- The terminal host writes Studio3D's object/track/selection state, never loose viewport meshes; this preserves Modify, hierarchy, autosave and export.
- Register command implementations and documentation together in the terminal registry; this prevents unsupported commands from appearing in help/schema.
- Store procedural texture recipes as plain material payloads and evaluate SDF/marching cubes in a Web Worker; this keeps scene files compact and expensive organic modelling off the UI thread.
