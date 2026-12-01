# token-radar-01-v4-entry

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/diboyy/token-radar-01-v2-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/diboyy/token-radar-01-v2-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)


Token Radar v4 ("radar-4"): every genuine pre-token protocol in the DefiLlama
snapshot ranked by expected value — a fitted implied value times 12-month
launch odds. The value model is fitted on the snapshot's own live-token
protocols (log-log OLS of market cap on TVL, per-category residuals shrunk
toward the global mean), validated held-out twice plus walk-forward plus a
noise control, and shown with its validation numbers on the page. Launch odds
come from a Weibull current-status fit on the peers' record and fall with age.
All 758 protocols are accounted for in named lanes: 198 ranked, 128 live,
432 set aside with a reason and a fitted price.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

The program fits its own model from the snapshot on every run and refuses to
ship when the fit does not beat a flat TVL-multiple baseline held-out.
