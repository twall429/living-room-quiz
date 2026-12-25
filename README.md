# Living Room Quiz

A party quiz for one room. The TV shows the game and everyone answers on their phone. No app and no accounts.

## Play

1. On the TV (or a computer plugged into it), open the website and choose **This is the TV**, or go straight to `/tv.html`.
2. On phones, scan the QR code, or open the website and type the code on the TV.
3. Tap your name, or add yourself with **I'm not on the list**.
4. Press **Start game** on the TV.

**One link for every game night:** on the TV, choose **Change code** and pick your own, such as `our-house`. The link `<website>/?g=our-house` then stays the same.

Keep the TV page open while you play, because it runs the game. If it gets refreshed, choose **Carry on**.

## Questions

Choose **Edit questions** on the TV page. Questions and names are saved in that browser only. To move questions to another device, use **Save to a file** and **Load from a file**.

Committing the saved file here as `questions.json` makes it the starting list on any new TV. If this repository is public, anyone can read that file, answers included.

## Scoring

- **Crowd:** everyone who picked the most popular answer gets 1 point. Ties all count.
- **Right answer:** everyone who got it right gets 1 point.

## How it works

Plain HTML, CSS and JavaScript on GitHub Pages, with no build step. `tv.html` and `js/tv.js` run the game. `index.html` and `js/play.js` are the phone page. Phones connect directly to the TV page with WebRTC, using [PeerJS](https://peerjs.com) and its free public service to make the introduction, so everyone needs internet access.

Includes PeerJS (MIT) and qrcode-generator by Kazuhiko Arase (MIT).
