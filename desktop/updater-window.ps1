param(
  [Parameter(Mandatory = $true)]
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'

$tempUiDir = ''
$logPath = Join-Path ([System.IO.Path]::GetTempPath()) 'chatly-updater.log'

function Write-UpdaterLog([string]$msg) {
  try {
    $line = "$(Get-Date -Format 'o') $msg`r`n"
    [System.IO.File]::AppendAllText($logPath, $line, [System.Text.Encoding]::UTF8)
  } catch {}
}

$installerPath = ''
$appExePath = ''
$oldPid = 0

function Start-SilentInstallerFallback([string]$exePath) {
  if (-not $exePath -or -not (Test-Path -LiteralPath $exePath)) { return $null }
  Write-UpdaterLog "Starting installer: $exePath"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exePath
  $psi.Arguments = '--updated /S --force-run'
  $psi.WorkingDirectory = (Split-Path -Parent $exePath)
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  try {
    return [System.Diagnostics.Process]::Start($psi)
  } catch {
    Write-UpdaterLog "Direct start failed ($($_.Exception.Message)), retrying with ShellExecute"
    try {
      $psiFallback = New-Object System.Diagnostics.ProcessStartInfo
      $psiFallback.FileName = $exePath
      $psiFallback.Arguments = '--updated /S --force-run'
      $psiFallback.WorkingDirectory = (Split-Path -Parent $exePath)
      $psiFallback.UseShellExecute = $true
      return [System.Diagnostics.Process]::Start($psiFallback)
    } catch {
      Write-UpdaterLog "Fallback start failed: $($_.Exception.Message)"
      return $null
    }
  }
}

try {
  if (-not (Test-Path -LiteralPath $ConfigPath)) {
    Write-UpdaterLog "Config not found: $ConfigPath"
    exit 1
  }

  $tempUiDir = Split-Path -Parent $ConfigPath
  $rawConfig = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
  $cfg = $rawConfig | ConvertFrom-Json

  $installerPath = [string]$cfg.installerPath
  $appExePath = [string]$cfg.appExePath
  $iconPath = [string]$cfg.iconPath
  try { $oldPid = [int]$cfg.oldPid } catch { $oldPid = 0 }
  $isDark = [bool]$cfg.isDark

  $titleText = if ($cfg.title) { [string]$cfg.title } else { 'Updating EChatly' }
  $subtitleText = [string]$cfg.subtitle
  $statusClosing = if ($cfg.statusClosing) { [string]$cfg.statusClosing } else { 'Closing EChatly...' }
  $statusInstalling = if ($cfg.statusInstalling) { [string]$cfg.statusInstalling } else { 'Installing update...' }
  $statusRelaunching = if ($cfg.statusRelaunching) { [string]$cfg.statusRelaunching } else { 'Restarting EChatly...' }
  $footerText = if ($cfg.footer) { [string]$cfg.footer } else { 'Please wait a moment. EChatly will reopen automatically.' }

  if (-not $installerPath -or -not (Test-Path -LiteralPath $installerPath)) {
    Write-UpdaterLog "Installer not found: $installerPath"
    exit 1
  }

  # Mark started so Electron knows PowerShell initialized successfully
  try {
    [System.IO.File]::WriteAllText((Join-Path $tempUiDir 'started.ok'), 'ok', [System.Text.Encoding]::UTF8)
  } catch {}
  Write-UpdaterLog "Updater UI starting (oldPid=$oldPid, installer=$installerPath)"

  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase

  if ($isDark) {
    $cardBg = '#141413'
    $cardBorder = '#2A2A27'
    $titleColor = '#F5F4F0'
    $subtitleColor = '#9A9A92'
    $statusColor = '#C8C7C0'
    $trackBg = '#242421'
    $footerColor = '#7F7E77'
    $accentColor = '#60A5FA'
    $iconBoxBg = '#1E2A44'
    $shadowOpacity = '0.52'
  } else {
    $cardBg = '#FFFFFF'
    $cardBorder = '#DFDFDA'
    $titleColor = '#141413'
    $subtitleColor = '#6E6E68'
    $statusColor = '#454540'
    $trackBg = '#EAEAE5'
    $footerColor = '#85847E'
    $accentColor = '#2563EB'
    $iconBoxBg = '#EBF2FE'
    $shadowOpacity = '0.18'
  }

  [xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="EChatly Updater"
        Width="444"
        Height="226"
        WindowStyle="None"
        WindowState="Normal"
        AllowsTransparency="True"
        Background="Transparent"
        ResizeMode="NoResize"
        WindowStartupLocation="CenterScreen"
        Topmost="True"
        ShowInTaskbar="True">
  <Grid Margin="18">
    <Border x:Name="CardBorder"
            CornerRadius="16"
            Background="$cardBg"
            BorderBrush="$cardBorder"
            BorderThickness="1"
            Padding="24,22,24,20">
      <Border.Effect>
        <DropShadowEffect Color="#000000" BlurRadius="24" ShadowDepth="6" Opacity="$shadowOpacity" />
      </Border.Effect>
      <Grid>
        <Grid.RowDefinitions>
          <RowDefinition Height="Auto" />
          <RowDefinition Height="20" />
          <RowDefinition Height="Auto" />
          <RowDefinition Height="10" />
          <RowDefinition Height="Auto" />
          <RowDefinition Height="16" />
          <RowDefinition Height="Auto" />
        </Grid.RowDefinitions>

        <Grid Grid.Row="0">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="Auto" />
            <ColumnDefinition Width="14" />
            <ColumnDefinition Width="*" />
            <ColumnDefinition Width="Auto" />
          </Grid.ColumnDefinitions>

          <Border Grid.Column="0"
                  Width="44"
                  Height="44"
                  CornerRadius="12"
                  Background="$iconBoxBg">
            <Grid>
              <TextBlock x:Name="IconFallback"
                         Text="C"
                         FontFamily="Segoe UI"
                         FontSize="22"
                         FontWeight="Bold"
                         Foreground="#2563EB"
                         HorizontalAlignment="Center"
                         VerticalAlignment="Center" />
              <Image x:Name="AppIconImage"
                     Width="34"
                     Height="34"
                     Stretch="Uniform"
                     RenderOptions.BitmapScalingMode="HighQuality"
                     HorizontalAlignment="Center"
                     VerticalAlignment="Center" />
            </Grid>
          </Border>

          <StackPanel Grid.Column="2" VerticalAlignment="Center">
            <TextBlock x:Name="TitleBlock"
                       FontFamily="Segoe UI"
                       FontSize="16"
                       FontWeight="SemiBold"
                       Foreground="$titleColor"
                       TextTrimming="CharacterEllipsis" />
            <TextBlock x:Name="SubtitleBlock"
                       FontFamily="Consolas, Segoe UI"
                       FontSize="12"
                       Margin="0,3,0,0"
                       Foreground="$subtitleColor"
                       TextTrimming="CharacterEllipsis" />
          </StackPanel>

          <Button x:Name="MinButton"
                  Grid.Column="3"
                  Width="28"
                  Height="28"
                  VerticalAlignment="Top"
                  Margin="6,-6,-6,0"
                  Background="Transparent"
                  BorderThickness="0"
                  Cursor="Hand"
                  Content="−"
                  FontSize="16"
                  FontWeight="SemiBold"
                  Foreground="$subtitleColor" />
        </Grid>

        <Grid Grid.Row="2">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*" />
            <ColumnDefinition Width="Auto" />
          </Grid.ColumnDefinitions>
          <TextBlock x:Name="StatusBlock"
                     Grid.Column="0"
                     FontFamily="Segoe UI"
                     FontSize="12.5"
                     FontWeight="Medium"
                     Foreground="$statusColor"
                     TextTrimming="CharacterEllipsis" />
          <TextBlock x:Name="PercentBlock"
                     Grid.Column="1"
                     FontFamily="Consolas, Segoe UI"
                     FontSize="12.5"
                     FontWeight="SemiBold"
                     Foreground="$accentColor"
                     Margin="12,0,0,0"
                     Text="8%" />
        </Grid>

        <Grid Grid.Row="4" x:Name="ProgressTrack" Height="8">
          <Border CornerRadius="4" Background="$trackBg" />
          <Border x:Name="ProgressFill"
                  HorizontalAlignment="Left"
                  Width="24"
                  CornerRadius="4">
            <Border.Background>
              <LinearGradientBrush StartPoint="0,0.5" EndPoint="1,0.5">
                <GradientStop Color="#2563EB" Offset="0" />
                <GradientStop Color="#3B82F6" Offset="1" />
              </LinearGradientBrush>
            </Border.Background>
          </Border>
        </Grid>

        <TextBlock x:Name="FooterBlock"
                   Grid.Row="6"
                   FontFamily="Segoe UI"
                   FontSize="11.5"
                   Foreground="$footerColor"
                   TextTrimming="CharacterEllipsis" />
      </Grid>
    </Border>
  </Grid>
</Window>
"@

  $reader = New-Object System.Xml.XmlNodeReader $xaml
  $window = [Windows.Markup.XamlReader]::Load($reader)

  $cardBorderEl = $window.FindName('CardBorder')
  $appIconImg = $window.FindName('AppIconImage')
  $iconFallback = $window.FindName('IconFallback')
  $titleBlock = $window.FindName('TitleBlock')
  $subtitleBlock = $window.FindName('SubtitleBlock')
  $statusBlock = $window.FindName('StatusBlock')
  $percentBlock = $window.FindName('PercentBlock')
  $progressTrack = $window.FindName('ProgressTrack')
  $progressFill = $window.FindName('ProgressFill')
  $footerBlock = $window.FindName('FooterBlock')

  $titleBlock.Text = $titleText
  if ($subtitleText) {
    $subtitleBlock.Text = $subtitleText
  } else {
    $subtitleBlock.Visibility = 'Collapsed'
  }
  $statusBlock.Text = $statusClosing
  $footerBlock.Text = $footerText

  if ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
    try {
      $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
      $bmp.BeginInit()
      $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
      $bmp.UriSource = New-Object System.Uri($iconPath, [System.UriKind]::Absolute)
      $bmp.EndInit()
      $bmp.Freeze()
      $appIconImg.Source = $bmp
      $iconFallback.Visibility = 'Collapsed'
    } catch {
      $appIconImg.Visibility = 'Collapsed'
    }
  } else {
    $appIconImg.Visibility = 'Collapsed'
  }

  $cardBorderEl.Add_MouseLeftButtonDown({
    try { $window.DragMove() } catch {}
  })

  function Update-ProgressVisual([double]$pct) {
    $clamped = [Math]::Max(4.0, [Math]::Min(100.0, $pct))
    $trackWidth = $progressTrack.ActualWidth
    if ($trackWidth -le 0) { $trackWidth = 360.0 }
    $progressFill.Width = [Math]::Round($trackWidth * ($clamped / 100.0), 1)
    $percentBlock.Text = "$([Math]::Round($clamped))%"
  }

  $script:phase = 'closing'
  $script:progress = 8.0
  $script:phaseAt = [DateTime]::UtcNow
  $script:installerProc = $null
  $script:relaunchAttempted = $false

  $appProcName = if ($appExePath) {
    [System.IO.Path]::GetFileNameWithoutExtension($appExePath)
  } else {
    'EChatly'
  }

  $timer = New-Object System.Windows.Threading.DispatcherTimer
  $timer.Interval = [TimeSpan]::FromMilliseconds(80)
  $timer.Add_Tick({
    $now = [DateTime]::UtcNow
    $phaseMs = ($now - $script:phaseAt).TotalMilliseconds

    if ($script:phase -eq 'closing') {
      $oldAlive = $false
      if ($oldPid -gt 0) {
        $p = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
        if ($null -ne $p) { $oldAlive = $true }
      }
      if ($script:progress -lt 16.0) {
        $script:progress += 0.9
      }
      Update-ProgressVisual $script:progress

      if ((-not $oldAlive -and $phaseMs -ge 350) -or $phaseMs -ge 7500) {
        $statusBlock.Text = $statusInstalling
        $script:installerProc = Start-SilentInstallerFallback $installerPath
        $script:phase = 'installing'
        $script:phaseAt = $now
        if ($null -eq $script:installerProc) {
          Write-UpdaterLog 'Installer failed to launch'
          $script:phase = 'relaunching'
          $script:phaseAt = $now
        }
      }
      return
    }

    if ($script:phase -eq 'installing') {
      $remaining = 92.0 - $script:progress
      if ($remaining -gt 0.2) {
        $script:progress += [Math]::Max(0.14, $remaining * 0.032)
      }
      Update-ProgressVisual $script:progress

      $exited = $true
      if ($null -ne $script:installerProc) {
        try {
          $script:installerProc.Refresh()
          $exited = $script:installerProc.HasExited
        } catch {
          $exited = $true
        }
      }

      if ($exited) {
        $exitCode = -1
        try { $exitCode = $script:installerProc.ExitCode } catch {}
        Write-UpdaterLog "Installer exited with code $exitCode"
        $script:progress = 100.0
        Update-ProgressVisual 100.0
        $statusBlock.Text = $statusRelaunching
        $script:phase = 'relaunching'
        $script:phaseAt = $now
      }
      return
    }

    if ($script:phase -eq 'relaunching') {
      Update-ProgressVisual 100.0
      $newRunning = @(Get-Process -Name $appProcName -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $oldPid }).Count -gt 0

      if (-not $newRunning -and -not $script:relaunchAttempted -and $phaseMs -ge 2200) {
        $script:relaunchAttempted = $true
        if ($appExePath -and (Test-Path -LiteralPath $appExePath)) {
          Write-UpdaterLog "Relaunching Chatly manually: $appExePath"
          try {
            Start-Process -FilePath $appExePath -WorkingDirectory (Split-Path -Parent $appExePath) | Out-Null
          } catch {
            Write-UpdaterLog "Manual relaunch error: $($_.Exception.Message)"
          }
        }
      }

      if (($newRunning -and $phaseMs -ge 700) -or $phaseMs -ge 4500) {
        $timer.Stop()
        $window.Close()
      }
    }
  })

  $window.Add_ContentRendered({
    try {
      $window.WindowState = 'Normal'
      $window.Topmost = $true
      $minBtn = $window.FindName('MinButton')
      if ($minBtn) {
        $minBtn.Add_Click({ $window.WindowState = 'Minimized' })
      }
      $winIcoPath = if ($cfg.windowIconPath) { [string]$cfg.windowIconPath } else { '' }
      if ($winIcoPath -and (Test-Path -LiteralPath $winIcoPath)) {
        $bmpFrame = [System.Windows.Media.Imaging.BitmapFrame]::Create((New-Object Uri($winIcoPath)))
        $window.Icon = $bmpFrame
      } elseif ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
        $bmpFrame = [System.Windows.Media.Imaging.BitmapFrame]::Create((New-Object Uri($iconPath)))
        $window.Icon = $bmpFrame
      }
      [void]$window.Activate()
    } catch {}
    Update-ProgressVisual $script:progress
    $timer.Start()
  })

  $window.Add_Closed({
    try { $timer.Stop() } catch {}
    try {
      if ($installerPath -and (Test-Path -LiteralPath $installerPath)) {
        Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
      }
      Get-ChildItem -Path ([System.IO.Path]::GetTempPath()) -Filter 'Chatly-Setup-Update-*.exe' -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
      }
      if ($tempUiDir -and (Test-Path -LiteralPath $tempUiDir) -and $tempUiDir.EndsWith('chatly-update-ui')) {
        Remove-Item -LiteralPath $tempUiDir -Recurse -Force -ErrorAction SilentlyContinue
      }
      if ($logPath -and (Test-Path -LiteralPath $logPath)) {
        Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  })

  [void]$window.ShowDialog()
} catch {
  Write-UpdaterLog "Updater UI crashed: $($_.Exception.ToString())"
  if ($installerPath -and (Test-Path -LiteralPath $installerPath)) {
    Start-Sleep -Milliseconds 600
    [void](Start-SilentInstallerFallback $installerPath)
  }
  exit 1
}
