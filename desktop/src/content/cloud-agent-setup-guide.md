# Crux Cloud

Crux Cloud is your own always-on copy of Crux, running on a Linux server you control. When this computer is off, WhatsApp, Telegram and Discord messages automatically route to it, so your agent never goes offline.

You bring the server. Crux never sees or stores your API keys: they travel to your server end-to-end encrypted, locked to the one-time pairing code only you hold.

## What you need

- Any Linux server with Docker. A $5/month VPS is plenty (Hetzner, DigitalOcean, etc.).
- Free option: Oracle Cloud "Always Free" gives you a 4-core ARM server at no cost. Tip: convert the account to Pay-As-You-Go after signup. You still pay $0 within free limits, but Oracle stops reclaiming idle machines.
- RAM: 2 GB is recommended. 1 GB servers (like the AWS free tier) work too, but you must add swap first; see the one-time fix in Step 1. Disk: ~4 GB free is enough.

## Step 1. Install Docker on the server

SSH into your server and run:

```
curl -fsSL https://get.docker.com | sh
```

If you already have Docker, skip this.

### Only 1 GB of RAM? Add swap (one time, free)

On small servers the AI engine can run out of memory and replies will fail. Give Linux a 2 GB safety buffer on disk:

```
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

The last line makes it survive server reboots. This costs nothing; it uses the disk you already have. Servers with 2 GB+ RAM can skip this.

## Step 2. Generate a pairing code in Crux

In Crux, open Settings, then Remote. On the Crux Cloud card, click Pair Device.

Crux shows a complete `docker run` command with your one-time code already filled in. The code expires in 15 minutes and works exactly once.

## Step 3. Run the command on your server

Paste the command into your server's terminal. It looks like this:

```
docker run -d --name crux-cloud --restart=always \
  -v crux-data:/data \
  -e CRUX_PAIR_CODE=XXXX-XXXX-XXXX-XXXX \
  {dockerImage}
```

The container starts, claims your code, decrypts your keys, and connects. Crux flips the card to Online by itself, usually within seconds.

`--restart=always` means the agent survives server reboots on its own.

## How routing works

- PC on: channels talk to your desktop, exactly like today.
- PC off: messages fail over to Crux Cloud within seconds.
- The conversation stays where it is. Your desktop coming back online never interrupts a cloud conversation; you switch whenever you want:

| Command | What it does |
| --- | --- |
| `/agent` | Shows which device is answering, with online status for both. |
| `/agent desktop` | Routes this conversation to your desktop. |
| `/agent cloud` | Routes this conversation to Crux Cloud. |

`/projects` and `/sessions` show both devices' lists, labeled 🖥 Desktop and ☁️ Cloud. Pick any entry and the conversation moves to that device.

## Good to know

- The desktop and Crux Cloud are two separate workspaces: each has its own projects, sessions and files. Sessions started on one resume on that one.
- API keys you add or change on the desktop sync to Crux Cloud automatically (encrypted end-to-end).
- The container opens no ports. It only connects outward, so it's safe behind any firewall.
- Browser control (Chrome extension) stays desktop-only for now.

## Managing the container

| Task | Command on the server |
| --- | --- |
| View status logs | `docker logs -f crux-cloud` |
| Restart | `docker restart crux-cloud` |
| Stop | `docker stop crux-cloud` |
| Update to latest | `docker pull {dockerImage}` then `docker rm -f crux-cloud` and run the pair command again with a fresh code |
| Remove completely | `docker rm -f crux-cloud` and `docker volume rm crux-data` |

## Re-pairing

Lost the server, or want to move to a new one? Just click Pair Device again. A new code is generated, the old sync secret is rotated, and the previous container stops receiving updates. Your projects and sessions on the server are kept; pairing only replaces the device identity.
