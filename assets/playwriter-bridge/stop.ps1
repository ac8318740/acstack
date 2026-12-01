# stop.ps1 – Canonical "stop the bridge" entry point.
#
# Stops every Playwriter-* scheduled task - which covers the document opener
# and its tunnel too, both registered under the same prefix - kills any
# lingering bridge
# processes (relay.ps1, tunnel.ps1), reaps orphan ssh.exe children that
# were carrying the reverse forward, and confirms 127.0.0.1:19988 is no
# longer bound. Prints a one-line verdict.
#
# Safe to run at any time. No-ops if the bridge is already down.
#
# Implementation notes:
# - The sweep matches on command line. Since this script itself may run
#   from a shell whose command line contains 'playwriter-bridge', we
#   exclude $PID (and its parent) to avoid self-kill.
# - When the launcher is force-killed, its ProcessExit handler does NOT
#   run, so the ssh.exe child it spawned is orphaned. A dedicated pass
#   looks for ssh.exe processes carrying the 19988 reverse forward and
#   kills them explicitly.

param(
    # Stop only this task and reap its process tree, instead of the whole bridge.
    # sync.ps1 and register-tasks.ps1 call this before restarting or replacing a task.
    [string]$Name
)

$ErrorActionPreference = 'Continue'

# Stop-ScheduledTask returns as soon as the stop is queued, and the scheduler
# force-terminates launcher.exe rather than letting its ProcessExit handler run,
# so the launcher's WMI descendant kill never fires. The child PowerShell - and
# the node.exe opener.ps1/relay.ps1 spawned, or the ssh.exe tunnel.ps1 spawned -
# survives as an orphan still holding its port. The task started next can then
# never bind, the new script never actually runs, and sync.ps1 prints
# "restarted" anyway. Observed on Windows 11 26200: across a changed opener.js,
# a Stop/Start pair left the same node.exe PID serving 19989. Unregistering a
# running task in register-tasks.ps1 leaves the same orphans: two tunnel trees
# once competed on 19988, writing interleaved lines into one log.
#
# So: request the stop, wait for the instance to really go, then reap what is
# left. Scoped by the task's own registered argument string so a tunnel task
# never reaps its sibling on the other port or the other VM. launcher.exe drops
# the quotes around -File when it builds the child command line, which is why
# the comparison is de-quoted on both sides.
if ($Name) {
    $task = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
    $want = if ($task) { ($task.Actions.Arguments -replace '"', '') } else { $null }

    Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue

    for ($i = 0; $i -lt 20; $i++) {
        $state = (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue).State
        if ($state -ne 'Running') { break }
        Start-Sleep -Milliseconds 250
    }

    if (-not $want) { exit 0 }

    $survivors = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -replace '"', '') -eq $want
    })
    foreach ($p in $survivors) {
        # Children first. Killing the supervisor alone re-orphans the node.exe
        # or ssh.exe it was holding, which is the whole bug this guards against.
        Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.ProcessId)" -ErrorAction SilentlyContinue |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "acstack bridge: reaped surviving $Name process (PID $($p.ProcessId))"
    }
    exit 0
}

$selfPid = $PID
try { $selfParent = (Get-CimInstance Win32_Process -Filter "ProcessId=$selfPid").ParentProcessId } catch { $selfParent = 0 }

function Should-Skip {
    param([int]$TargetPid)
    return ($TargetPid -eq $selfPid) -or ($TargetPid -eq $selfParent)
}

Write-Host "Stopping Playwriter-* scheduled tasks..."
$tasks = Get-ScheduledTask -TaskName 'Playwriter-*' -ErrorAction SilentlyContinue
foreach ($t in $tasks) {
    try {
        Stop-ScheduledTask -TaskName $t.TaskName -ErrorAction SilentlyContinue
        Write-Host "  stopped: $($t.TaskName)"
    } catch {
        Write-Host "  (could not stop $($t.TaskName): $_)"
    }
}

# Pass 1: kill launcher.exe / PowerShell children that were driving the
# bridge. Excludes this script and its parent so we do not kill ourselves.
$bridgePattern = 'playwriter-bridge'
$pass1 = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.CommandLine -and
        $_.CommandLine -match $bridgePattern -and
        -not (Should-Skip $_.ProcessId)
    }

foreach ($p in $pass1) {
    try {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "  killed: PID $($p.ProcessId) ($($p.Name))"
    } catch { }
}

Start-Sleep -Milliseconds 500

# Pass 2: reap orphan ssh.exe reverse-forward children. Required because
# Stop-Process -Force on the launcher does not run the launcher's
# ProcessExit handler, so the ssh.exe it parented survives. Match on the
# reverse-forward argument pattern (narrow, scoped to the two ports this setup
# owns - 19988 for the bridge, 19989 for the document opener) so this never
# touches an unrelated ssh session.
$sshRemnants = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.Name -eq 'ssh.exe' -and
        $_.CommandLine -and
        ($_.CommandLine -match '1998[89]:127\.0\.0\.1:1998[89]' -or $_.CommandLine -match '-R\s+"?1998[89]:') -and
        -not (Should-Skip $_.ProcessId)
    }

foreach ($p in $sshRemnants) {
    try {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "  killed: PID $($p.ProcessId) (ssh.exe, reverse forward)"
    } catch { }
}

Start-Sleep -Milliseconds 500

# Pass 3: reap the orphan node.exe that relay.ps1 spawned (playwriter serve)
# and still binds 19988, and the one opener.ps1 spawned and still binds 19989.
# Identify each by whatever owns the port, then kill only if its command line
# names the thing we expect - so we never touch an unrelated listener that
# happens to be on either port.
$owned = @{ 19988 = 'playwriter'; 19989 = 'opener\.js' }
foreach ($port in $owned.Keys) {
    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $listener) {
        $ownerPid = [int]$conn.OwningProcess
        if ($ownerPid -le 0) { continue }
        if (Should-Skip $ownerPid) { continue }
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerPid" -ErrorAction SilentlyContinue
        if (-not $proc) { continue }
        if ($proc.CommandLine -and $proc.CommandLine -match $owned[$port]) {
            try {
                Stop-Process -Id $ownerPid -Force -ErrorAction SilentlyContinue
                Write-Host "  killed: PID $ownerPid ($($proc.Name), orphan listener on $port)"
            } catch { }
        } else {
            Write-Host "  NOT killing PID $ownerPid ($($proc.Name)): command line does not match '$($owned[$port])'" -ForegroundColor Yellow
        }
    }
}

Start-Sleep -Milliseconds 500

$stillUp = @()
foreach ($port in $owned.Keys) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        $stillUp += $port
    }
}
if ($stillUp) {
    Write-Host ""
    Write-Host "VERDICT: PARTIALLY down – something still listens on $($stillUp -join ', ')" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "VERDICT: bridge and opener are down" -ForegroundColor Green
exit 0
