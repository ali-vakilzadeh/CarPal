# Reinstalling the VPS and setting up SSH again

For the owner, on the Windows PC. Server: `185.110.190.201`, login `root`, SSH alias `carpal-test`.

Do the steps in order. Every command block says where to run it: **PC** means PowerShell on your computer, **server console** means the web console (VNC or "noVNC") in the hosting provider's panel.

## What changes and what does not

Two different keys are involved, and only one of them has to change:

| Key                 | Whose                                           | After a reinstall                                                                                                                          |
| :------------------ | :---------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **Server host key** | The VPS. Your PC remembers it in `known_hosts`. | Always new. SSH then refuses with `REMOTE HOST IDENTIFICATION HAS CHANGED` until you delete the old entry (step 4).                        |
| **Your login key**  | You. Files `carpal_test` and `carpal_test.pub`. | The server forgets it, so it must be installed again. The old key still works: a new one is optional. If you want to keep it, skip step 1. |

## Before you reinstall

- The staging server was saved on 2026-12-11 at 14:39 UTC in `secrets/restore-base-2/` (databases, settings, uploads, code, TLS certificates; checksums verified). **Anything you change on the server after that time is lost.** If you did change something, ask Claude for a new copy first.
- The reinstall formats the disk. That also removes the leftover files in `/root`.

## Step 1. Make a new login key (optional)

**PC:**

```powershell
cd $env:USERPROFILE\.ssh

# Keep the old key under another name
Rename-Item carpal_test     carpal_test.old
Rename-Item carpal_test.pub carpal_test.old.pub

# Make the new key under the same name, so the "carpal-test" alias keeps working
ssh-keygen -t ed25519 -f "$env:USERPROFILE\.ssh\carpal_test" -C "carpal-test"
```

`ssh-keygen` asks for a passphrase twice. Press **Enter** both times for this test server, because Claude's commands cannot type a passphrase. For the production server, use a separate key **with** a passphrase.

You now have two files:

- `carpal_test` is the **private** key. Never send it to anyone or paste it anywhere.
- `carpal_test.pub` is the **public** key. This is the one the server gets.

## Step 2. Reinstall the VPS

In the provider's panel:

1. Choose reinstall or rebuild, and select **Ubuntu 24.04**. Do not take 26.04: it only offers PostgreSQL 18, and CarPal is tested on 16.
2. If the panel has a field for an **SSH key**, paste your public key there. To copy it, on the **PC**:

   ```powershell
   Get-Content $env:USERPROFILE\.ssh\carpal_test.pub | Set-Clipboard
   ```

3. Start the reinstall and save the new root password if the panel shows one.
4. When it is finished, check that the IP address is still `185.110.190.201`. If it changed, stop and tell Claude: the DNS records and the SSH alias have to change too.

## Step 3. Read the new server fingerprint

The fingerprint proves that your PC is talking to your server and not to something in between. Read it in the **server console** of the panel, logged in as `root`:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

It prints something like `256 SHA256:AbC…xyz root@… (ED25519)`. Keep this window open for the next step.

## Step 4. Delete the old server from known_hosts and connect

**PC:**

```powershell
ssh-keygen -R 185.110.190.201
ssh carpal-test
```

SSH shows the new server's fingerprint and asks `Are you sure you want to continue connecting (yes/no/[fingerprint])?`

- Compare the `SHA256:…` text with step 3. If it is the same, type `yes`.
- If it is different, type `no` and tell Claude.

What happens next depends on step 2:

- **You get a prompt like `root@…:~#`:** the key works. Type `exit` and go to step 6.
- **It asks for a password, or says `Permission denied (publickey)`:** the server does not have your key yet. Go to step 5.

## Step 5. Put your public key on the server (only if needed)

**If the server accepts the root password**, on the **PC** (it asks for the new root password once):

```powershell
Get-Content $env:USERPROFILE\.ssh\carpal_test.pub | ssh root@185.110.190.201 "umask 077; mkdir -p /root/.ssh; tr -d '\r' >> /root/.ssh/authorized_keys"
```

**If it refuses passwords**, use the **server console**. Paste your public key (one line, starts with `ssh-ed25519`) between the quotes:

```bash
mkdir -p /root/.ssh && chmod 700 /root/.ssh
echo 'PASTE THE PUBLIC KEY LINE HERE' >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

Then try `ssh carpal-test` again. It must log in without asking for a password.

## Step 6. Check the alias

**PC:**

```powershell
Get-Content $env:USERPROFILE\.ssh\config
ssh carpal-test "hostname; lsb_release -ds"
```

The config must contain this block. If it is missing, add it with `notepad $env:USERPROFILE\.ssh\config`:

```
Host carpal-test
    HostName 185.110.190.201
    User root
    IdentityFile ~/.ssh/carpal_test
```

The second command must answer without a password and show `Ubuntu 24.04`.

## Step 7. Update the key copies (only if you made a new key)

1. Copy the new key to the project's private folder, which is never pushed to git. **PC:**

   ```powershell
   Copy-Item $env:USERPROFILE\.ssh\carpal_test, $env:USERPROFILE\.ssh\carpal_test.pub C:\Projects\CarPal\secrets\ -Force
   ```

2. WinSCP and PuTTY need the key in `.ppk` format. Open **PuTTYgen** → **Load** → show "All Files" → choose `carpal_test` → **Save private key** → save as `C:\Projects\CarPal\secrets\carpal_test.ppk`.
3. WinSCP and PuTTY keep their own list of known servers, so each shows its own warning at the next connection. Compare the fingerprint with step 3 again before you accept.

Once everything works, delete `carpal_test.old` and `carpal_test.old.pub`.

## Step 8. Give Claude the flag

Write: **"VPS is reinstalled, ssh carpal-test works"**. Claude then installs CarPal from the documents alone, restores the backup, and measures how long it takes (plan tasks T2.2 and T2.3). Please do not install anything on the server yourself before that, because the test needs a clean machine.

## If something goes wrong

| Message                                             | Cause                                                 | What to do                                                                                                               |
| :-------------------------------------------------- | :---------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `REMOTE HOST IDENTIFICATION HAS CHANGED`            | The old server is still in `known_hosts`              | Step 4: `ssh-keygen -R 185.110.190.201`. If it comes back later **without** a reinstall, do not connect and tell Claude. |
| `Permission denied (publickey)`                     | The server does not have your public key              | Step 5                                                                                                                   |
| `UNPROTECTED PRIVATE KEY FILE` or `bad permissions` | Other Windows users can read the private key          | PC: `icacls "$env:USERPROFILE\.ssh\carpal_test" /inheritance:r /grant:r "$($env:USERNAME):F"`                            |
| `Connection timed out`                              | The network drops connections, or the VPS is starting | Turn off the VPN and try several times. If it never works, check in the panel that the VPS is running.                   |
| `REMOTE HOST…` is gone but WinSCP still warns       | WinSCP has its own list                               | Normal after a reinstall: compare with step 3, then accept                                                               |
