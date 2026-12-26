# ============================================================================
# KSBM 80mm HTTP Thermal Print Bridge (Dedicated Port 9101)
# Cloudflare Route: https://print.kwikstop.com.au -> http://127.0.0.1:9101
# - NEVER listens on port 9100 (strictly reserved for IdealPOS PrintBridge_Fast_50ms.ps1)
# - NEVER calls WinSpool / OpenPrinter / WritePrinter or USB POS80 directly
# - ALWAYS strips ESC/POS cash drawer-kick bytes (1B 70)
# ============================================================================
$ErrorActionPreference = "Stop"

$ListenPrefix = "http://127.0.0.1:9101/"
$AuthToken    = 'ksbm-print-4812'

# Modular Printer Target (switch between the two options below):
#   Option A (Default - Wi-Fi Printer):       $TargetHost = '192.168.31.190' ; $TargetPort = 9100
#   Option B (Local POS80 via Fast_50ms.ps1): $TargetHost = '127.0.0.1'      ; $TargetPort = 9100
$TargetHost   = '192.168.31.190'
$TargetPort   = 9100

$LineWidth    = 42
$TcpTimeoutMs = 4000

function Strip-CashDrawerKick([byte[]]$Bytes) {
    $out = New-Object System.Collections.Generic.List[byte]
    for ($i = 0; $i -lt $Bytes.Length; $i++) {
        # Strip ESC p m t1 t2 (0x1B 0x70 ...) so KSBM can never kick the cash drawer
        if ($Bytes[$i] -eq 0x1B -and ($i + 1) -lt $Bytes.Length -and $Bytes[$i + 1] -eq 0x70) {
            $skip = [Math]::Min(4, $Bytes.Length - 1 - $i)
            $i += $skip
            continue
        }
        $out.Add($Bytes[$i])
    }
    return $out.ToArray()
}

function Pad-Row([string]$Left, [string]$Right, [int]$Width) {
    $l = if ($Left) { $Left.Trim() } else { "" }
    $r = if ($Right) { $Right.Trim() } else { "" }
    $maxL = [Math]::Max(1, $Width - $r.Length - 1)
    if ($l.Length -gt $maxL) { $l = $l.Substring(0, $maxL) }
    $space = [Math]::Max(1, $Width - $l.Length - $r.Length)
    return ($l + (" " * $space) + $r)
}

function Build-EscPosSlip($Payload) {
    $eqLine = "=" * $LineWidth
    $dashLine = "-" * $LineWidth
    $lines = New-Object System.Collections.Generic.List[string]

    $biz = if ($Payload.businessName) { [string]$Payload.businessName } else { "BOBA ON THE GO" }
    $lines.Add($biz.ToUpper())
    if ($Payload.abn)     { $lines.Add("ABN: $($Payload.abn)") }
    if ($Payload.address) { foreach ($ln in ([string]$Payload.address -split "`r?`n")) { if ($ln.Trim()) { $lines.Add($ln.Trim()) } } }
    if ($Payload.phone)   { $lines.Add("Tel: $($Payload.phone)") }

    $lines.Add($eqLine)
    $lines.Add("80MM PACKING SLIP")
    $lines.Add($eqLine)
    $lines.Add((Pad-Row "Docket #:" ([string]$Payload.docketNumber) $LineWidth))
    $lines.Add((Pad-Row "Date:" ([string]$Payload.date) $LineWidth))
    $lines.Add((Pad-Row "Time:" ([string]$Payload.time) $LineWidth))
    $lines.Add($dashLine)
    $lines.Add("DELIVER TO: $(if ($Payload.customerName) { $Payload.customerName } else { 'Customer' })")
    if ($Payload.customerAccountNumber) { $lines.Add("Acc #: $($Payload.customerAccountNumber)") }
    if ($Payload.customerAddress) { foreach ($ln in ([string]$Payload.customerAddress -split "`r?`n")) { if ($ln.Trim()) { $lines.Add($ln.Trim()) } } }
    if ($Payload.customerPhone) { $lines.Add("Ph: $($Payload.customerPhone)") }
    $lines.Add($dashLine)
    $lines.Add((Pad-Row "Product (Unit)" "Qty" $LineWidth))
    $lines.Add($dashLine)

    foreach ($item in $Payload.items) {
        $rawQty = [int]$item.quantity
        $isSor = ($item.lineType -eq "sor") -or ($rawQty -lt 0)
        $qtyVal = if ($isSor) { -[Math]::Abs($rawQty) } else { [Math]::Abs($rawQty) }
        $qtyStr = if ($qtyVal -gt 0) { "+$qtyVal" } else { "$qtyVal" }
        $lines.Add((Pad-Row "$($item.productName) ($($item.unit))" $qtyStr $LineWidth))
        if ($isSor) {
            $reason = if ($item.sorReason) { ": $($item.sorReason)" } else { "" }
            $lines.Add("  [SOR / RETURN$reason]")
        }
    }

    $supStr = if ([int]$Payload.totalSupplied -gt 0) { "+$($Payload.totalSupplied)" } else { "$($Payload.totalSupplied)" }
    $lines.Add($eqLine)
    $lines.Add((Pad-Row "Total Supplied:" $supStr $LineWidth))
    $lines.Add((Pad-Row "Total SOR / Returns:" "$($Payload.totalSor)" $LineWidth))
    $lines.Add((Pad-Row "NET DOCKET TOTAL:" "$($Payload.netTotal)" $LineWidth))
    if ($Payload.netBreakdownText) { $lines.Add("Net: $($Payload.netBreakdownText)") }
    $lines.Add($dashLine)
    if ($Payload.footerNote) { $lines.Add([string]$Payload.footerNote) }
    $lines.Add("")
    $lines.Add("")
    $lines.Add("")

    $init = [byte[]]@(0x1B, 0x40)                 # ESC @ (init only)
    $body = [System.Text.Encoding]::UTF8.GetBytes(($lines -join "`n"))
    $cut  = [byte[]]@(0x1D, 0x56, 0x42, 0x00)     # GS V B 0 (partial cut)

    $combined = New-Object byte[] ($init.Length + $body.Length + $cut.Length)
    [Array]::Copy($init, 0, $combined, 0, $init.Length)
    [Array]::Copy($body, 0, $combined, $init.Length, $body.Length)
    [Array]::Copy($cut,  0, $combined, $init.Length + $body.Length, $cut.Length)

    return Strip-CashDrawerKick $combined
}

function Send-RawTcp([string]$HostAddr, [int]$Port, [byte[]]$Bytes) {
    $safeBytes = Strip-CashDrawerKick $Bytes
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect($HostAddr, $Port, $null, $null)
        if (-not $ar.AsyncWaitHandle.WaitOne($TcpTimeoutMs, $false)) {
            throw "Timed out connecting to printer target $HostAddr:$Port"
        }
        $client.EndConnect($ar)
        $stream = $client.GetStream()
        $stream.WriteTimeout = $TcpTimeoutMs
        $stream.Write($safeBytes, 0, $safeBytes.Length)
        $stream.Flush()
    } finally {
        $client.Close()
    }
}

function Write-JsonResponse($Response, [int]$StatusCode, [hashtable]$BodyObj) {
    $json = $BodyObj | ConvertTo-Json -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers["Access-Control-Allow-Origin"] = "*"
    $Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $Response.Headers["Access-Control-Allow-Headers"] = "Content-Type"
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($ListenPrefix)
$listener.Start()

Write-Host "[KSBM PrintBridge] Listening strictly on $ListenPrefix" -ForegroundColor Green
Write-Host "[KSBM PrintBridge] Target: $TargetHost:$TargetPort (1B 70 drawer-kick stripped, no WinSpool)" -ForegroundColor Cyan

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        try {
            if ($req.HttpMethod -eq "OPTIONS") {
                Write-JsonResponse $res 200 @{ status = "ok" }
                continue
            }

            if ($req.HttpMethod -eq "GET") {
                Write-JsonResponse $res 200 @{
                    status = "ok"
                    listen = $ListenPrefix
                    target = "$TargetHost:$TargetPort"
                    drawerKickAllowed = $false
                }
                continue
            }

            if ($req.HttpMethod -ne "POST") {
                Write-JsonResponse $res 405 @{ status = "error"; error = "Method not allowed" }
                continue
            }

            $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
            $rawBody = $reader.ReadToEnd()
            $reader.Close()

            $payload = $rawBody | ConvertFrom-Json
            if ($AuthToken -and ([string]$payload.token).Trim() -ne $AuthToken) {
                Write-JsonResponse $res 401 @{ status = "error"; error = "Invalid print bridge token" }
                continue
            }

            $escPosBytes = Build-EscPosSlip $payload
            Send-RawTcp $TargetHost $TargetPort $escPosBytes

            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Printed $($payload.docketNumber) -> $TargetHost:$TargetPort ($($escPosBytes.Length) bytes)"
            Write-JsonResponse $res 200 @{
                status = "printed"
                target = "$TargetHost:$TargetPort"
                bytes  = $escPosBytes.Length
            }
        } catch {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] ERROR: $($_.Exception.Message)" -ForegroundColor Red
            Write-JsonResponse $res 502 @{
                status = "error"
                error  = $_.Exception.Message
            }
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
