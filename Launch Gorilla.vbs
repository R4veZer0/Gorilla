Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "D:\Gorilla"
WshShell.Run """D:\Gorilla\Launch Gorilla.bat""", 0, False
