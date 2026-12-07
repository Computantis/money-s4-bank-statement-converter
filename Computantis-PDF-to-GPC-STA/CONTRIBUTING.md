# Contributing

Contributions require prior agreement with the repository owner because the project is not distributed under an open-source license.

Before submitting a change:

1. Use only synthetic fixtures with invented names, accounts and amounts.
2. Never commit PDF statements, GPC/STA exports, XML files, screenshots or archives containing banking data.
3. Run `npm run validate`.
4. Keep each bank parser isolated and preserve existing export formats.
5. Document any change to fixed positions, encoding, record length or balance validation.

Pull requests containing customer information must be closed and the exposed data removed from Git history.
