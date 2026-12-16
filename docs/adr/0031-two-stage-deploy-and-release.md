# Separate deployment from release

Installing a build for our own use says nothing about which version users can obtain. Projects can enable Deploy and Release independently. A formal version covering every affected package completes a step even if it skipped deployment. Auto-advance stops at deployment.

A second line inside a single stage would mix work awaiting installation with work ready to publish. An arbitrary environment pipeline would require each project to define what counts as delivery. Two optional stages give libraries, services and applications the same completion rules.

Local deployment records stay outside Git so even a mirror push cannot publish them. Explicitly shared deployments use a separate ref namespace to keep timestamps out of version lists. These refs are visible to repository readers. Existing configurations without a scope retain their tag behavior.

Use Deploy and Release consistently in both languages. The retired Chinese wording conflated installation with publication. Keep old session titles, guide headings, deployment tags and the terminal state code readable. Previously archived work stays complete.
