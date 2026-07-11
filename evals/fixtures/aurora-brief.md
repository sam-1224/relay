# Project Aurora — Internal Brief

Project Aurora is the internal codename for the next-generation
game-streaming overlay, scheduled for beta on 15 September 2026.

Key facts:
- Lead engineer: Priya Raghavan
- Budget: $2.4 million for FY2026
- Target latency: under 45 milliseconds end-to-end
- The rendering pipeline uses Vulkan with a WebGPU fallback.

The kill-switch decision date is 1 August 2026: if latency exceeds
60 ms in staged tests, Aurora ships desktop-only.

## Team

Besides Priya, the core team includes Marco Diaz (streaming protocol),
Wen Zhang (client rendering), and Aditi Rao (QA automation). The team
reports to VP Engineering Tomas Keller.

## Risks

The top risk is codec licensing: AV1 hardware decode is unavailable on
roughly 30% of the target install base, forcing an H.264 fallback that
raises bandwidth cost by an estimated 18%.
