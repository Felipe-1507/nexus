import { execFile } from 'node:child_process';

/** Lado maior da imagem convertida, em pixels (o Claude reduz as maiores, então não vale mandar mais). */
const MAX_SIDE = 2400;
const TIMEOUT_MS = 90_000;

// Decodifica com o WIC do Windows (o mesmo do app Fotos: DNG e outros RAW, HEIC, TIFF, BMP, AVIF) e grava um JPEG,
// girado conforme a orientação da foto e reduzido a MAX_SIDE. Os caminhos chegam por variável de ambiente, nunca
// colados no script.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$in = [IO.File]::OpenRead($env:NEXUS_IMG_IN)
try {
  $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($in, [Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile, [Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
  $frame = $decoder.Frames[0]
  $group = New-Object Windows.Media.TransformGroup
  $k = [Math]::Min(1.0, ${MAX_SIDE} / [Math]::Max($frame.PixelWidth, $frame.PixelHeight))
  if ($k -lt 1) { $group.Children.Add((New-Object Windows.Media.ScaleTransform($k, $k))) }
  $orientation = 1
  try { $orientation = [int]$frame.Metadata.GetQuery('System.Photo.Orientation') } catch {}
  $angle = switch ($orientation) { 3 { 180 } 6 { 90 } 8 { 270 } default { 0 } }
  if ($angle) { $group.Children.Add((New-Object Windows.Media.RotateTransform($angle))) }
  $image = if ($group.Children.Count) { New-Object Windows.Media.Imaging.TransformedBitmap($frame, $group) } else { $frame }
  $encoder = New-Object Windows.Media.Imaging.JpegBitmapEncoder
  $encoder.QualityLevel = 90
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($image))
  $out = [IO.File]::Create($env:NEXUS_IMG_OUT)
  try { $encoder.Save($out) } finally { $out.Close() }
} finally { $in.Close() }
`;

/** Converte uma foto que o Claude não lê (DNG, HEIC...) num JPEG. Rejeita se o Windows não souber abrir o arquivo. */
export function convertToJpeg(input: string, output: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      {
        windowsHide: true,
        timeout: TIMEOUT_MS,
        env: { ...process.env, NEXUS_IMG_IN: input, NEXUS_IMG_OUT: output },
      },
      (err, _stdout, stderr) => (err ? reject(new Error(stderr.trim() || err.message)) : resolve()),
    );
  });
}
