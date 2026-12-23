---
title: OBS overlay
part: screens
manuals: screens-director, display
summary: Use an Overlay screen as a Browser source in OBS for streams: transparent background, top bar and score bar.
---
An **Overlay** screen is made for streaming software such as OBS. Its background is transparent: a slim top bar (banner, phase, clock) and a score bar at the bottom, with the middle left free for the camera picture.

![The OBS overlay of Arena B over a transparent background.](screenshots/display-overlay.png)

During an elimination the top bar names the round: **Semi-final**, **Bronze final** or **Final**.

![The overlay during the final, over a camera picture.](screenshots/display-final-overlay.png)

In a longer timeout and between matches the overview shows the elimination rounds with their results. The match that is on is marked.

![The overview during a timeout in the final: semi-finals and bronze final with their scores.](screenshots/display-final-overlay-overview.png)

Between matches the next two matches stand below the overview.

![Before the first semi-final: the rounds and the next two matches.](screenshots/display-elimination-overlay-next.png)

After a match the result is up for a moment.

![The result of the final on the overlay.](screenshots/display-final-overlay-result.png)

## Add it to OBS

1. On the Displays page add a screen with **Kind** **Overlay** and the ring you stream; copy its **Screen link**.
2. In OBS add a **Browser** source, paste the link as URL and set the size to **1920 × 1080**.
3. Put the browser source above your camera source.

The overlay follows the ring like a hall screen: it shows the running bout, the overview during a longer timeout, the result, and the next match with the overview between bouts. The director can put up something else: see [Controlling the screens](topic:director-panel).

> **Tip:** Give each streamed ring its own overlay screen, so you can renew one link without touching the others.
