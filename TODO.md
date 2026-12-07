# TODO

Outstanding items for this template repo. Remove this file once everything below is done.

## GitHub repo settings

These are configured on GitHub, not in the repo, so they are not picked up by a commit.

- [X] Mark the repo as a template so **Use this template** appears.
- [X] Disable **Wiki** and **Projects** under **Settings > General > Features**. Repos created from the template inherit these settings.
- [X] Decide whether to keep visibility as **Internal** or make the template public - repo will be internal.
- [ ] Run the **Sync labels** workflow once from the Actions tab (or push `.github/labels.yml` to `main`) so the labels defined in `.github/labels.yml` exist on this repo. Verify `needs-triage`, `needs-more-info`, `confirmed`, `dependencies`, and `github-actions` were created.

## Content to fill in

- [X] `README.md`: replace the `TODO: Add the link once documented in Confluence.` placeholder in the **Before making the repo public** section with the link to the review process.
- [ ] `CODE_OF_CONDUCT.md`: confirm `community@uipath.com` is the correct address for reporting code of conduct concerns, or replace it.
- [ ] `.github/CODEOWNERS`: confirm `@UiPath-Samples/developer-relations` is the team that should receive review requests on every sample repo.
- [ ] `.github/ISSUE_TEMPLATE/question.yml`: confirm the Community Forum is where general product questions should be redirected.

## Decisions to make

- [ ] Agree the list of product topic tags that the README tells authors to pick from, and document them in `README.md` under **Before making the repo public**.
- [ ] Decide whether `.github/labels.yml` should delete labels not in the file (`skip-delete: false`, current setting) or leave extra labels alone. Deleting keeps repos consistent but will remove any labels a maintainer adds by hand.
- [ ] Decide whether to add a CI workflow that lints or builds the code in `setup/` and `completed/`. This depends on the languages used across tutorials and may need to be per-repo rather than in the template.

## Before the first `sample-*` repo is created

- [ ] Walk through the **Creating a new sample repo** steps in `README.md` once end to end and fix anything that is unclear or missing.
- [ ] Confirm `README.template.md` has every section the docs team expects in a sample README.
