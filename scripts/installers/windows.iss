; Built in CI: ISCC /DAppVersion=x.y.z /DSourceDir=... /DOutputDir=... windows.iss
[Setup]
AppId=AgentMiki
AppName=Agent Miki
AppVersion={#AppVersion}
AppPublisher=glayph
DefaultDirName={localappdata}\Programs\AgentMiki
DefaultGroupName=Agent Miki
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
ChangesEnvironment=yes
Compression=lzma2
SolidCompression=yes
OutputDir={#OutputDir}
OutputBaseFilename=agent-miki-setup-{#AppVersion}-x64

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Agent Miki"; Filename: "{cmd}"; Parameters: "/k """"{app}\bin\miki.cmd"" start"""; WorkingDir: "{userdocs}"
Name: "{userdesktop}\Agent Miki"; Filename: "{cmd}"; Parameters: "/k """"{app}\bin\miki.cmd"" start"""; WorkingDir: "{userdocs}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"
Name: "addtopath"; Description: "Add the miki command to PATH"

[Registry]
Root: HKCU; Subkey: "Environment"; ValueType: expandsz; ValueName: "Path"; ValueData: "{olddata};{app}\bin"; Tasks: addtopath; Check: NotOnPath

[Code]
function NotOnPath: Boolean;
var
  Path: string;
begin
  if not RegQueryStringValue(HKCU, 'Environment', 'Path', Path) then Path := '';
  Result := Pos(';' + Lowercase(ExpandConstant('{app}\bin')) + ';', ';' + Lowercase(Path) + ';') = 0;
end;
