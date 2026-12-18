' Start de bode onzichtbaar op de achtergrond (gebruikt door Taakplanner).
Set fso = CreateObject("Scripting.FileSystemObject")
map = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = map
sh.Run "node """ & map & "\bode.mjs"" --blijf", 0, False
