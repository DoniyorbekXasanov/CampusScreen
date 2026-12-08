# Campus Screen Controller

Control any TV or monitor from your phone or computer over your university Wi-Fi or local network.

- **You use `http://SERVER_IP/admin`** on your phone or laptop to **put pictures/videos on the monitor** or **take them down**.
- **The monitor uses `http://SERVER_IP/display`** inside an app called **Fully Kiosk Browser**. When the monitor turns on (even after a power outage), it opens **straight into pure fullscreen** — no address bar, no buttons, no website look at all.

---

## How the 3 Parts Work Together

```text
1. Ubuntu Server (in IT Room)
   Runs the website 24/7
          ▲                    ▲
          │ (Same Wi-Fi / LAN) │
          ▼                    ▼
2. Your Phone or Laptop      3. Monitor + Android Box (e.g. Hikvision DS-D60E-B)
   Opens /admin                 Runs Fully Kiosk Browser
   Uploads & removes media      Opens /display automatically in pure fullscreen
```

---

## Before You Start (What You Need)

1. **An Ubuntu server** (in your IT department room or a virtual machine) with:
   - Its **IP address** (example: `10.10.20.55` — we will call this `SERVER_IP`)
   - Your **username** and **password** to log into it
2. **A monitor or TV** connected by HDMI to an **Android box** (like a **Hikvision DS-D60E-B** or any Android TV box).
3. **A USB mouse** (plug it into the Android box so you can click things during setup).
4. **Your own laptop or Mac** (in the same project folder).

---

# Part 1: Put the Website on Your Ubuntu Server

> **What is Terminal?** It is the text window where you type commands.
> - On **Mac**: press `Cmd + Space`, type `Terminal`, and press `Enter`.
> - On **Windows**: press the `Windows` key, type `PowerShell`, and press `Enter`.

### Step 1: Copy the website files to your Ubuntu server
Open Terminal on **your own computer**, go to this project folder, and run these two commands.
*(Replace `username` with your Ubuntu username, and `SERVER_IP` with your Ubuntu server's IP address.)*

```bash
ssh username@SERVER_IP "mkdir -p ~/campus-screen"
scp -r package.json server.js .env.example public username@SERVER_IP:~/campus-screen/
```

When it asks `Are you sure you want to continue connecting?`, type `yes` and press `Enter`. Then type your Ubuntu password (you won't see dots or stars when typing — that is normal) and press `Enter`.

---

### Step 2: Log into your Ubuntu server
In the same Terminal window, run:

```bash
ssh username@SERVER_IP
```

Enter your password again. You are now inside your Ubuntu server!

---

### Step 3: Double-check your Ubuntu server's IP address
Run:
```bash
hostname -I
```
Write down the first IP number it prints (for example: `10.10.20.55`). That is your **`SERVER_IP`**.

---

### Step 4: Install Node.js and Nginx on Ubuntu
Copy and paste these 4 commands one by one (if asked for your password, type it and press `Enter`):

```bash
sudo apt update
sudo apt install -y curl nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

Check that Node.js installed properly:
```bash
node -v
```
It should print something like `v20.x.x`.

---

### Step 5: Install packages and set your admin password
Run these commands to go into your project folder, install the needed packages, and create your settings file:

```bash
cd ~/campus-screen
npm install
cp .env.example .env
nano .env
```

Now you are inside a simple text editor (`nano`). Change these two lines:
- `ADMIN_PASSWORD=changeme123` → change `changeme123` to your own secret password.
- `SESSION_SECRET=change-this-to-any-random-text-2026` → change it to any long random text.

To save and close `nano`:
1. Press `Ctrl + O` (the letter O)
2. Press `Enter`
3. Press `Ctrl + X`

---

### Step 6: Make the website stay ON forever (even after server reboot)
We use a tool called **PM2** so the website never stops when you close Terminal:

```bash
sudo npm install -g pm2
pm2 start server.js --name campus-screen
pm2 save
pm2 startup
```

> **Important:** After you run `pm2 startup`, it may print a long command on screen starting with `sudo env PATH=...`. If it does, **copy that exact line, paste it, and press `Enter`** once.

Check that your website is running:
```bash
pm2 status
```
You should see `campus-screen` with status **`online`**.

---

### Step 7: Set up Nginx (so you don't have to type `:3000` in the URL)
Run:
```bash
sudo nano /etc/nginx/sites-available/campus-screen
```

Paste this exact text inside:
```nginx
server {
    listen 80;
    server_name _;

    # Allow image and video uploads up to 50 MB
    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;

        # Needed so the monitor updates immediately
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding off;
    }
}
```

Save and close (`Ctrl + O`, then `Enter`, then `Ctrl + X`).

Now turn on this configuration and restart Nginx:
```bash
sudo ln -s /etc/nginx/sites-available/campus-screen /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl restart nginx
```
*(After `sudo nginx -t`, it should say `syntax is ok` and `test is successful`.)*

---

### Step 8: Open port 80 in the Ubuntu firewall
Run:
```bash
sudo ufw allow 80/tcp
```

**Done with the server!** Your website is now live:
- **Admin Control Page:** `http://SERVER_IP/admin`
- **Monitor Display Page:** `http://SERVER_IP/display`

---

# Part 2: Connect the Monitor (Auto-Start Fullscreen)

We will install **Fully Kiosk Browser** on the Android box connected to your monitor.
Why? Because when the monitor or electricity turns off and back on, this app **opens automatically in pure fullscreen** and shows your pictures/videos with zero browser bars.

### Step 1: Connect hardware and network
1. Plug the **HDMI cable** from your Android box (e.g. Hikvision `DS-D60E-B`) into the monitor.
2. Plug a **USB mouse** into the Android box.
3. Connect the Android box to the **same university Wi-Fi or LAN cable** that can reach your Ubuntu server.

### Step 2: Test the link in Chrome first!
Before installing anything, open **Chrome** (or the built-in browser) on the Android box and type:
```text
http://SERVER_IP/display
```
*(Make sure you type `http://`, NOT `https://`.)*
- If you see a **pure black screen** (or your uploaded picture), it works! Move to Step 3.
- If it says **"This site can't be reached"**, check **Part 4 (Troubleshooting)** below before continuing.

### Step 3: Install Fully Kiosk Browser
- **If the box has Google Play Store:**
  Open Play Store, search for **Fully Kiosk Browser & App Lockdown**, and install it.
- **If the box does NOT have Google Play Store** (common on Hikvision `DS-D60E-B`):
  1. On your computer, go to [https://www.fully-kiosk.com/](https://www.fully-kiosk.com/) and download the **APK** file.
  2. Copy the `.apk` file onto a **USB flash drive**.
  3. Plug the USB flash drive into the Android box, open the **File Manager** app, click the `.apk` file, and install it. *(If Android asks to allow "Install from unknown sources", turn it ON.)*

### Step 4: Configure Fully Kiosk Browser
Open **Fully Kiosk Browser**. Swipe from the **left edge of the screen to the right** (with your mouse) to open the menu, then click **Settings** and set these exact options:

1. **Web Content Settings → Start URL:**
   Type:
   ```text
   http://SERVER_IP/display
   ```
2. **Toolbars and Appearance** (hides all website/browser bars):
   - **Show Address Bar** → **OFF**
   - **Show Status Bar** → **OFF**
   - **Show Navigation Bar** → **OFF**
   - **Show Action Bar** → **OFF**
3. **Device Management** (turns on automatically & never sleeps):
   - **Launch on Boot** → **ON**
   - **Keep Screen On** → **ON**
4. **Web Auto Reload** (handles slow Wi-Fi after power cuts):
   - **Auto Reload on Page Error** → set to **`10`** seconds
5. **Kiosk Mode** *(optional, locks the screen so nobody exits the app)*:
   - **Enable Kiosk Mode** → **ON**
   - **Kiosk Mode PIN** → set any 4-digit PIN you will remember.

### Step 5: Allow Android permissions (Very Important!)
So that **Launch on Boot** actually works when the power restarts:
1. Open Android **Settings → Apps → Fully Kiosk Browser**.
2. Find **Display over other apps** (or **Draw over other apps**) and turn it **ON**.
3. Go to Android **Settings → Display → Sleep** and set it to **Never** (or the highest number available).

### Step 6: Test a full restart
Unplug the Android box's power cable (or restart it) and plug it back in.
Wait 30–60 seconds: it should boot up and **automatically open `http://SERVER_IP/display` in pure fullscreen**!

---

# Part 3: How to Control the Monitor Every Day

You can do this from **your phone or laptop** in the IT room (or anywhere on the same university Wi-Fi):

1. Open your browser and go to:
   ```text
   http://SERVER_IP/admin
   ```
2. Enter the `ADMIN_PASSWORD` you created in Part 1, Step 5.
3. At the top, you will see a green badge like **`1 screen connected`** — this means the monitor is online and listening.

### What you can do:
- **Put pictures or videos on the monitor:**
  1. Click the upload box (or drag files onto it).
  2. Choose how many seconds each picture stays on screen (default is `10` seconds).
  3. Click **Upload to Monitor**. The monitor updates immediately!
- **Take a picture down temporarily:**
  Click **Hide** next to that picture. It disappears from the monitor immediately, but stays saved in your list so you can click **Show** later.
- **Delete a picture permanently:**
  Click **Delete** and confirm.
- **Show only ONE picture right now (urgent announcement):**
  Click **Show Now** on that picture. Only that picture will stay on the monitor until you click **Resume Full Playlist**.
- **Change the order:**
  Click **Up** or **Down** on any item.

---

# Part 4: Troubleshooting

### 1. Monitor says "This site can't be reached" or "Connection timed out"
- **Check if the website is running on Ubuntu:**
  Log into Ubuntu via SSH and run:
  ```bash
  pm2 status
  sudo systemctl status nginx
  ```
  If `campus-screen` is not `online`, run `pm2 restart campus-screen`.
- **Check if your phone/laptop can open it on the same Wi-Fi:**
  Connect your phone to the **exact same Wi-Fi** as the monitor and open `http://SERVER_IP/display`.
  If your phone also cannot open it, the university network/router is blocking connections between the Wi-Fi and the Ubuntu server's IP. Ask your university IT team to allow **port 80 (HTTP)** from the campus Wi-Fi to `SERVER_IP`.

### 2. Upload says "File exceeds the 50 MB limit"
If you want to upload larger videos (for example, 100 MB):
1. On Ubuntu, edit `.env` (`nano ~/campus-screen/.env`) and change `MAX_FILE_SIZE_MB=100`.
2. Edit Nginx (`sudo nano /etc/nginx/sites-available/campus-screen`) and change `client_max_body_size 100M;`.
3. Restart both:
   ```bash
   pm2 restart campus-screen
   sudo systemctl restart nginx
   ```

### 3. I forgot my admin password
1. Log into Ubuntu via SSH.
2. Run `nano ~/campus-screen/.env`
3. Change `ADMIN_PASSWORD=...` to a new password, save (`Ctrl + O`, `Enter`, `Ctrl + X`).
4. Run `pm2 restart campus-screen`.
