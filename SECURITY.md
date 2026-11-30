# Security policy

## Reporting a vulnerability

Please report security problems **privately**, never in a public issue, pull request or discussion.

Use GitHub's private reporting: open the repository's **Security** tab, choose **Report a vulnerability**
([direct link](https://github.com/emberyard/idx/security/advisories/new)), and include:

- what an attacker can do, and what they need first (a hostile repository, a local account, a paired phone…);
- steps to reproduce, or a proof of concept;
- the IDX version (Settings ▸ About) and the agent CLI involved.

You will get a reply within 7 days. We will agree on a fix and a disclosure date with you, and credit you in the
advisory unless you ask us not to.

## Supported versions

Only the latest release gets security fixes. The app installs updates from
[emberyard/idx-releases](https://github.com/emberyard/idx-releases/releases).

## Scope

In scope: the IDX app, its local host service, the phone remote and the agent drivers in this repository. Of special
interest: anything that lets a project folder, a chat or an agent run commands, change files or approve requests
without the person's click.

Out of scope: problems in the agent CLIs themselves (report those to their vendors) and attacks that already need full
control of the user's macOS account.
