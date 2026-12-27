# Contributing to SyncTape

Reproducible failures make the best bug reports. Attach a small synthetic JSON trace and describe which value you expected at which step. Remove names, tokens, private prompts and client data. For a version conflict, **Runs → Export for a bug report** prepares a reduced recording. Review the event structure and summary before attaching anything. A screenshot can help with layout bugs. Include the browser and viewport width.

## Development

1. Use Node.js 22.13 or newer. Run `npm ci`.
2. Run `npm run build`, then `npm start`. Rebuild after editing source.
3. Run `npm test`. Install Python 3.10+ for the cross-language tests or set `PYTHON` to your Python executable. The optional MongoDB test needs `MONGODB_URI` pointing at a development server. It creates a uniquely named collection under `synctape_test` and removes that collection at the end.
4. Install Chromium once with `npx playwright install --only-shell chromium`. After a build, run `npm run test:browser`.
5. Run `npm run format:check` before sending a pull request. Use `npm run format` for automatic formatting.

Keep changes focused. For replay changes, add a short regression test with the event sequence, final memory and expected status. For UI changes, verify the layout at a narrow phone width and at desktop width.

## Release builds

`npm run build` writes the standalone viewer to `dist/web/index.html`. The CI job uploads it as the `synctape-offline` artifact. CI also packages the SDK as `synctape-package` and saves both MongoDB recordings as `synctape-restart-traces`. A standalone HTML file for the selected conflict is available in `synctape-restart-report`. The public viewer is served from the `gh-pages` branch. That branch contains only the compiled viewer, the license and a .nojekyll file. Publish a tested build by updating its index.html in a separate worktree, then check the deployed page against that build.

```sh
git fetch origin gh-pages
git worktree add --detach ../synctape-pages origin/gh-pages
cp dist/web/index.html ../synctape-pages/index.html
git -C ../synctape-pages add index.html
git -C ../synctape-pages commit -m "Update standalone viewer"
git -C ../synctape-pages push origin HEAD:gh-pages
git worktree remove ../synctape-pages
```

Use `npm pack` for a distributable SDK and CLI archive. Never commit a local database, credentials, private recordings or node_modules.
