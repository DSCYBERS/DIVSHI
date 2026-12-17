' Launches a command with no visible console window (window style 0) and waits for completion.
Option Explicit
Dim shell, i, cmd, arg
If WScript.Arguments.Count = 0 Then WScript.Quit 1
Set shell = CreateObject("WScript.Shell")
cmd = ""
For i = 0 To WScript.Arguments.Count - 1
  arg = WScript.Arguments(i)
  If InStr(arg, " ") > 0 Or InStr(arg, vbTab) > 0 Or arg = "" Then
    arg = """" & Replace(arg, """", """""") & """"
  End If
  If i > 0 Then cmd = cmd & " "
  cmd = cmd & arg
Next
WScript.Quit shell.Run(cmd, 0, True)
