# Enregistre ta clé API ElevenLabs dans les variables d'environnement de ton compte Windows.
# La clé est tapée ici, masquée, et n'est jamais affichée ni écrite dans un fichier du projet.
Write-Host "Ta clé API ElevenLabs commence par sk_ (elevenlabs.io > Developers > API Keys > Create API key)."
Write-Host "Attention : l'identifiant affiché dans la liste des clés ne fonctionne pas, il faut la clé complète."
$secure = Read-Host -AsSecureString "Colle ta clé (elle reste masquée), puis Entrée"
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
$key = $key.Trim()
if (-not $key) { Write-Host "Aucune clé saisie : rien n'a été enregistré."; exit 1 }
if (-not $key.StartsWith('sk_')) { Write-Host "Ce n'est pas une clé API (elle doit commencer par sk_). Rien n'a été enregistré."; exit 1 }
[Environment]::SetEnvironmentVariable('ELEVENLABS_API_KEY', $key, 'User')
Write-Host "Clé enregistrée. Tu peux fermer cet onglet et prévenir Claude."
