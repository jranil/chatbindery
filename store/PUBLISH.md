# Release checklist

## GitHub

- Keep the [repository](https://github.com/jranil/chatbindery) and [privacy policy](https://github.com/jranil/chatbindery/blob/main/PRIVACY.md) public. Keep the bundled privacy notice and public policy in sync.
- Review the source and history for private data. Use fictional chat data for screenshots and tests.
- Run `npm run build` and attach `dist/ChatBindery.zip` to the matching GitHub release. Include the source, [GPLv3](../LICENSE), build scripts and tests in the release commit. Keep official downloads free.
- Check that the download link in the README works while signed out.

## Chrome Web Store

1. Use the [developer dashboard](https://chrome.google.com/webstore/devconsole) for your own registered publisher account. Check the current [listing fields](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) and [program policies](https://developer.chrome.com/docs/webstore/program-policies/policies).
2. Upload **only `dist/ChatBindery.zip`**. Use English, a productivity category and free distribution. Copy the [listing text, permission reasons and reviewer steps](LISTING.md). Check that the reviewer’s sample ZIP opens without signing in.
3. Use [the 128 px icon](../extension/icon128.png), [library](library.png) and [search](search.png) screenshots at 1280 × 800, plus the [440 × 280 tile](tile.png). The images contain fictional data. Regenerate with `npm run store`.
4. Enter the public privacy URL. Disclose handling of personally identifiable information, personal communications and website content, including local-only processing. Explain the active WhatsApp tab check, local names and contact labels, files, run status, folder handle and CSV downloads and Obsidian folder exports. No browsing history is retained. No analytics, ad tracking, remote code, third-party data transfer or sales. Check the live dashboard definitions against the shipped build before certifying.
5. Test the packaged version in Chrome with a private test folder. Check denied site access, a phone import, both CSV downloads, relative links in a copied Obsidian export, offline HTML, and an authorized web scan with repeat updates. Do not share customer data or credentials with reviewers. Use the dashboard's test-instructions field for any required access arrangements.
6. Review the [WhatsApp terms](https://www.whatsapp.com/legal/terms-of-service) for your intended use and countries. No name guarantees permission for automated capture, immunity from restrictions or store approval. Do not advertise a complete backup or guaranteed account safety.
7. Submit for review from the publisher account. Verify installation and the privacy link after approval. Use the tagged package. Each store update requires a higher manifest version.

## What goes where

| Destination | Files |
| --- | --- |
| Chrome item upload | `dist/ChatBindery.zip` |
| Chrome listing | `store/*.png` and `extension/icon128.png` |
| Source repository | Tracked Git files, including `LICENSE` and tests |
| User data | Private local folders outside the repository |
