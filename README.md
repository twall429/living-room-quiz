# Living Room Quiz

A party quiz for one room. A laptop, iPad or phone hosts the game, the TV shows it, and everyone answers on their phone. No app and no accounts.

## Play

1. **Host** (laptop, iPad or phone): open the website and choose **Host a game**, or go to `/host.html`. Keep this page open and on screen while you play, because it runs the game. If it gets refreshed, choose **Carry on**.
2. **TV**, either way:
   - open the website in the TV's browser, choose **This is a TV** and enter the code, or
   - share the host's screen to the TV.
3. **Players:** scan the QR code, or open the website and enter the code. Tap your name, or add yourself with **I'm not on the list**.
4. Press **Start game** on the host.

**Same link every game night:** on the host, choose **Change code** and pick your own, such as `our-house`. Then the player link is always `<website>/?g=our-house` and the TV link is `<website>/tv.html?g=our-house`.

## Questions

Choose **Edit questions** on the host page. Questions and names are saved in that browser only. To move questions to another device, use **Save to a file** and **Load from a file**.

Committing the saved file here as `questions.json` makes it the starting list on any new host. If this repository is public, anyone can read that file, answers included.

## Scoring

- **Crowd:** everyone who picked the most popular answer gets 1 point. Ties all count.
- **Right answer:** everyone who got it right gets 1 point.

## How it works

Plain HTML, CSS and JavaScript on GitHub Pages, with no build step. GitHub only serves the files; the host page runs the game.

| Page | Code | What it does |
| --- | --- | --- |
| `host.html` | `js/host.js` | Game, scoring, timers and question editor |
| `tv.html` | `js/tv.js` | Display only |
| `index.html` | `js/play.js` | Players' phones |

`js/screen.js` draws the big screen for both the host and the TV. Everyone needs internet access, because devices find each other in one of two ways:

- **Direct:** [PeerJS](https://peerjs.com) and its free public service introduce the devices, which then talk to each other with WebRTC.
- **Backup relay** (`js/relay.js`): if a direct link doesn't open within 4 seconds, messages go through three free public relays at once ([shiftr.io](https://www.shiftr.io), [EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker) and [HiveMQ](https://www.hivemq.com/mqtt/public-mqtt-broker/)), so any one is enough. Messages are encrypted with a key made from the game code. A longer code is harder to guess.

Includes PeerJS (MIT) and qrcode-generator by Kazuhiko Arase (MIT).
