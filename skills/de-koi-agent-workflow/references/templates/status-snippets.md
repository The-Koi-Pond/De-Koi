# Status Snippets

Use these compact templates for in-progress updates, local closeouts, PR handoffs, and open decisions.

## In-Progress Update

```text
Status: <current phase — investigating / editing / verifying / blocked>
Claim: <one-sentence core claim and owner lane>
Verdict: <in progress / hypothesis tested / blocked on X>
Decision: <none, or exact question needing user input>
```

## Local Fix Receipt

```text
Done: <one-sentence outcome>
Claim: <core claim proven + owner lane>
Verdict: <proven locally / partial — gap noted>
Debt: <none / intentional / pre-existing / introduced — brief note>
Mud risk: <low / medium / high — one-line reason>
PR: <not opened (local by default)>
Decision: <none, or "ready to ship if you want a PR">
```

## PR Ready / Shipping Update

```text
Status: <draft PR opened / ready for review / waiting on CI or review>
Done: <summary of behavior changed and checks run>
Claim: <core claim + proof type (unit / harness / browser / Tauri)>
Verdict: <pr-health ready / blocked by X>
Debt: <none / tracked in #N>
Mud risk: <low / medium / high — one-line reason>
PR: <#N — URL (draft or ready)>
Decision: <none, or exact approval/action needed>
```
