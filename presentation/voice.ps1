# Génère la narration (une piste WAV par scène) avec une voix Windows installée.
#   powershell -ExecutionPolicy Bypass -File presentation\voice.ps1 [-Voice Paul]
param([string]$Voice = "Paul")

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $dir "voice"
New-Item -ItemType Directory -Force $out | Out-Null

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Op($op, [type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }

[Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$synth.Voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Language -eq "fr-FR" -and $_.DisplayName -like "*$Voice*" } | Select-Object -First 1
if (-not $synth.Voice) { throw "Voix '$Voice' introuvable" }

$lines = Get-Content (Join-Path $dir "narration.json") -Raw -Encoding UTF8 | ConvertFrom-Json
for ($i = 0; $i -lt $lines.Count; $i++) {
  $text = [System.Security.SecurityElement]::Escape($lines[$i])
  $ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='fr-FR'><prosody rate='-4%' pitch='-6%'>$text</prosody></speak>"
  $stream = Wait-Op ($synth.SynthesizeSsmlToStreamAsync($ssml)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  $size = [uint32]$stream.Size
  Wait-Op ($reader.LoadAsync($size)) ([uint32]) | Out-Null
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $file = Join-Path $out ("scene{0:D2}.wav" -f $i)
  [IO.File]::WriteAllBytes($file, $bytes)
  "{0}  {1:N1} s" -f (Split-Path -Leaf $file), (($size - 44) / 32000)
}
