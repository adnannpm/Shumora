param([Parameter(Mandatory=$true)][string]$Binary)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$desktopRoot = [System.Windows.Automation.AutomationElement]::RootElement
$process = Start-Process -FilePath (Resolve-Path $Binary).Path -PassThru
try {
    $window = $null
    $dialog = $null
    $windowTitle = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, 'Shumora')
    $welcomeButton = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, 'Got it')
    # Run against a fresh runner profile so that the embedded renderer's
    # release notes are an unambiguous startup signal, not just a window frame.
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($process.HasExited) { throw "Desktop exited with $($process.ExitCode)" }
        $window = $desktopRoot.FindFirst([System.Windows.Automation.TreeScope]::Children, $windowTitle)
        if ($window) {
            $dialog = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $welcomeButton)
            if ($dialog) { break }
        }
        Start-Sleep -Seconds 1
    }
    if (!$dialog) { throw 'Embedded Shumora renderer did not expose release notes' }
    Write-Host 'Windows desktop and embedded renderer started.'
} finally {
    if (!$process.HasExited) { Stop-Process -Id $process.Id }
}
