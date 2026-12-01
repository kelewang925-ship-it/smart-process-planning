param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Destination
)

$ErrorActionPreference = 'Stop'
$catia = [Runtime.InteropServices.Marshal]::GetActiveObject('CATIA.Application')
$document = $null
try {
    $document = $catia.Documents.Open($Source)
    try {
        $part = $document.Part
    } catch {
        throw 'Expected a CATIA PartDocument.'
    }
    if ($null -eq $part) { throw 'Expected a CATIA PartDocument.' }
    $document.ExportData([IO.Path]::ChangeExtension($Destination, $null), 'stp')
    $exported = [IO.Path]::ChangeExtension($Destination, '.stp')
    if (Test-Path -LiteralPath $exported -PathType Leaf) {
        Move-Item -LiteralPath $exported -Destination $Destination
    }
    if (-not (Test-Path -LiteralPath $Destination -PathType Leaf)) { throw 'CATIA produced no STEP file.' }
} finally {
    if ($null -ne $document) { $document.Close() }
}
