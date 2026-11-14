# JonLuca's Blog

Source code and complete edit history of JonLuca's Blog.

The live blog can be found [here](https://jonlu.ca).

## Static Assets

The static assets are served up to cloudflare R2 and hosted on assets.jonlu.ca

## Type checking

`pnpm typecheck` runs Astro's checker with the TypeScript 6 compatibility API and the standalone `tsc` command with TypeScript 7. The `typescript` and `@typescript/native` package aliases follow [Microsoft's side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6-0); Astro's checker still requires the TypeScript 6 API.
