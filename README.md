# template-tutorial-sample

Template repo to use when creating a new tutorial code sample repo in the `UiPath-Samples` org.

> **Delete everything above the `---` line below once you have filled in the tutorial README**, keeping the `Contributing` and `License` sections intact. The template that replaces this block is in [`README.template.md`](README.template.md).

## Creating a new sample repo

1. Click **Use this template** on this repo and create the new repo in `UiPath-Samples`.
1. Always prefix the new repo name with `sample-`. This makes it very clear that the code is not being presented as "production ready", which otherwise opens UiPath up to legal issues.
1. **DO NOT CHANGE** the license from the default **MIT** (**NOT MIT-0**) unless you have **written approval from the Legal team**.
1. Replace this `README.md` with the contents of `README.template.md`, fill in the placeholders, then delete `README.template.md`. The README must link back to the tutorial introduction page at `https://docs.uipath.com/getting-started/other/latest/<tutorial introduction page name>`.
1. Put the starting point for the tutorial in `setup/`, the finished code in `completed/`, and any screenshots in `images/`. Delete the `placeholder.txt` files once each folder has real content.
1. If the sample has a package manifest (`package.json`, `requirements.txt`, `*.csproj`, ...), add a matching entry to `.github/dependabot.yml`.
1. Update `.github/CODEOWNERS` if a team other than DevRel owns the tutorial.

## Before making the repo public

1. Required reviews have been completed. TODO: Add the link once documented in Confluence.
1. The `Contributing` and `License` sections at the bottom of the README were not deleted.
1. The repo name starts with `sample-`.
1. The repo has a good description set.
1. The repo details (gear icon on the right-hand side next to `About`) has:
   1. The URL of the tutorial in docs set under `Website`.
   1. Relevant topic tags are set. Always add `uipath` first, then one of the agreed product name topics.
   1. All options under `Include in the home page` are unchecked. We do not ship any compiled code, packages, releases, or deployments.
1. **Wiki**, **Projects**, and **Discussions** are disabled under **Settings > General > Features**.
1. The **Sync labels** workflow has run once (it runs automatically on the first push to `main`, or trigger it from the Actions tab) so the labels from `.github/labels.yml` exist.

## What is in this template

| Path | Purpose |
| --- | --- |
| `setup/` | Starting-point code the reader clones before beginning the tutorial |
| `completed/` | The finished code at the end of the tutorial |
| `images/` | Screenshots and diagrams used in the README |
| `.github/ISSUE_TEMPLATE/` | Bug report, feature request, and question forms. Blank issues are disabled. |
| `.github/PULL_REQUEST_TEMPLATE.md` | PR checklist including Conventional Commits |
| `.github/labels.yml` | Single source of truth for issue and PR labels, synced by `.github/workflows/sync-labels.yml` |
| `.github/dependabot.yml` | Keeps GitHub Actions (and any sample dependencies you add) up to date |
| `.github/CODEOWNERS` | Routes review requests to the owning team |
| `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` | Community health files. Leave these as-is. |

---

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. **Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)**.

---

## License

This sample code is licensed under the MIT License. See the [LICENSE](LICENSE) file.
