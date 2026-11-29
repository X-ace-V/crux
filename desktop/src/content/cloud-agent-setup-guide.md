# Crux Cloud

Your own always-on copy of Crux on a Linux server you control. When your PC is off, WhatsApp, Telegram, Discord, and Email messages route here, so the agent never goes offline.

Your API keys never reach Crux: they travel to your server end-to-end encrypted, locked to a one-time pairing code only you hold.

## What you need

- A Linux server with Docker. A $5/month VPS is plenty (Hetzner, DigitalOcean).
- Free option: Oracle Cloud "Always Free" gives a 4-core ARM server. Tip: switch it to Pay-As-You-Go after signup so Oracle stops reclaiming idle machines (still $0 within limits).
- 2 GB RAM recommended. 1 GB works if you add swap (Step 1). About 4 GB free disk.

## Step 1. Install Docker

SSH into the server and run:

```
curl -fsSL https://get.docker.com | sh
```

Already have Docker? Skip this.

### Only 1 GB RAM? Add swap (once, free)

Without it the AI can run out of memory and replies fail. Add a 2 GB buffer on disk:

```
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

The last line keeps it after reboots. Servers with 2 GB or more can skip this.

## Step 2. Get your pairing command

In Crux: Settings, then Remote, then Pair Device on the Crux Cloud card. Crux shows a full `docker run` command with your code already filled in. The code lasts 15 minutes and works once.

## Step 3. Run it on the server

Paste it into the terminal. It looks like this:

```
docker run -d --name crux-cloud --restart=always \
  -v crux-data:/data \
  -e CRUX_PAIR_CODE=XXXX-XXXX-XXXX-XXXX \
  {dockerImage}
```

It claims the code, decrypts your keys, and connects. Crux flips the card to Online within seconds. `--restart=always` means it survives server reboots.

## How routing works

- PC on: channels talk to your desktop, like today.
- PC off: they fail over to Crux Cloud within seconds.
- A conversation stays where it is. Your PC coming back never interrupts it. Switch when you want:

| Command | What it does |
| --- | --- |
| `/agent` | Shows which device is answering, with status for both. |
| `/agent desktop` | Routes this conversation to your desktop. |
| `/agent cloud` | Routes this conversation to Crux Cloud. |

`/projects` and `/sessions` show both devices' lists (🖥 Desktop, ☁️ Cloud). Pick any entry to move the conversation there.

## Good to know

- Desktop and Cloud are separate workspaces: each has its own projects, sessions, and files. A session resumes on the device it started on.
- API keys you add or change on the desktop sync to Cloud automatically (encrypted end-to-end).
- The container opens no ports. It only connects outward, so it is safe behind any firewall.
- Browser control (Chrome extension) is desktop-only for now.

## Managing the container

| Task | Command on the server |
| --- | --- |
| View logs | `docker logs -f crux-cloud` |
| Restart | `docker restart crux-cloud` |
| Stop | `docker stop crux-cloud` |
| Update | `docker pull {dockerImage}`, then `docker rm -f crux-cloud` and run the pair command again with a fresh code |
| Remove | `docker rm -f crux-cloud` and `docker volume rm crux-data` |

## Re-pairing

Moving to a new server? Click Pair Device again. A new code is generated, the old sync secret is rotated, and the previous container stops getting updates. Your server's projects and sessions stay; pairing only replaces the device identity.
