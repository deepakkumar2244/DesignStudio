# models/

Downloaded AI model files (gitignored). Never commit model weights.

- The list of models, their licenses, sizes and sha256 lives in [`ai/models.registry.json`](../ai/models.registry.json).
- Download / check / remove with `python scripts/download_models.py --list | <ids> | --all | --verify | --remove <ids>`.
- Browser models are copied to `apps/web/public/models/` by the same script.
- Only commercial-safe licenses (see `docs/SELF_HOSTED_AI.md`, section 0).
