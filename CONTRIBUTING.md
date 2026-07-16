# Contributing

Thanks for helping improve OSuite governed GitHub workflows.

Before opening a pull request:

1. Keep the action dependency-free unless a dependency is essential.
2. Run the local dry-run check:

   ```bash
   INPUT_DRY_RUN=true \
   INPUT_OSUITE_API_KEY=test_key \
   INPUT_ACTION_TYPE=deploy \
   INPUT_TARGET=local \
   INPUT_DECLARED_GOAL="Validate payload generation." \
   node dist/index.js
   ```

3. Avoid logging secrets or raw customer payloads.
4. Prefer adding examples over adding new required inputs.
