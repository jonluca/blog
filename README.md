# JonLuca's Blog

Source code and complete edit history of JonLuca's Blog.

The live blog can be found [here](https://jonlu.ca).

## Static Assets

The static assets are served up to cloudflare R2 and hosted on assets.jonlu.ca

Article images use responsive WebP variants from `src/lib/image-variants.json`.
Their URLs contain a hash of the generated file, so they can be cached for a year
without serving an old image after a replacement. Original uploads are preserved.

After adding or replacing an image:

1. Run `pnpm images:sync` to refresh the source dimensions.
2. Run `pnpm images:optimize` to prepare and inspect the variants locally.
3. Run `pnpm images:optimize --upload` to publish the variants and update the manifest.
4. Include the manifest in the site change and rebuild/deploy normally.

Publishing uses the same R2 credentials as `pnpm upload:file`. The download and
conversion cache lives in `.astro/image-variants/`. Ordinary builds use the
committed manifest and do not download or convert remote images.

## Type checking

`pnpm typecheck` runs Astro's checker with the TypeScript 6 compatibility API and the standalone `tsc` command with TypeScript 7. The `typescript` and `@typescript/native` package aliases follow [Microsoft's side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6-0); Astro's checker still requires the TypeScript 6 API.
