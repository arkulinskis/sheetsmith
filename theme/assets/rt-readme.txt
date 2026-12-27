{{TITLE}}
Made with Sheetsmith from {{FILE}} on {{DATE}}.

WHAT'S IN THIS FOLDER
  index.html             the app
  server.py              shares the app on your network (Python 3.8 or newer, nothing else to install)
  Start (Windows).bat    double-click this on Windows
  start.command          double-click this on a Mac
  start.sh               Linux or Raspberry Pi:  sh start.sh
  FOR-IT.txt             what the app and server do, for your IT team (network, data, macros)

START IT
  1. Put this folder on the computer that will share the app. It has to stay on while people use the app.
  2. Windows: double-click "Start (Windows).bat".
     Mac: double-click start.command (the first time, right-click it and choose Open).
     Linux / Raspberry Pi: open a terminal in this folder and type:  python3 server.py
  3. A window shows two addresses. Open the "On your network" one (it looks like http://192.168.1.20:{{PORT}}/)
     on any phone, tablet or computer connected to the same Wi-Fi or office network.
  Windows may ask whether Python may use the network: tick "Private networks" and click Allow.
  On a phone, use "Add to Home Screen" in the browser menu to open it like an app.

NO PYTHON YET?
  Windows: download it from https://www.python.org/downloads/ and tick "Add python.exe to PATH" while
           installing (or install "Python 3.12" from the Microsoft Store).
  Mac:     the first time you run start.command, macOS offers to install the developer tools; say yes.
           Or download it from https://www.python.org/downloads/
  Linux / Raspberry Pi: it's already installed.

YOUR DATA
  Everything is saved on the computer that runs server.py, in data/app.db, with a copy every day in
  data/backups. Nothing is sent to the internet.
  Two people change the same thing: the app shows both versions and asks which one to keep.
  Something went wrong, or a row was deleted: open Backups in the app, look inside a copy, and put back
  all of it or one table. A copy of how things are is made first, so that can be undone as well.
  A second copy on another disk (worth it: a broken disk takes data and copies with it): make a text file called
  second-copy.txt next to server.py with one line, a folder on another disk or a network folder, like  E:\Backups
  Every copy goes there too. After a broken disk: unzip the app on another computer, add the same second-copy.txt,
  start it, open Backups in the app and put the newest copy back.
  Undo: Activity takes back one edit, or everything one macro did.
  Excel copy any time: in the app, Export > Excel workbook.
  Start over with the workbook's data:   python server.py --reset    (the old data is kept in data/backups)
  Moving to another computer: copy the whole folder, data folder included.
  A new version from Sheetsmith: replace index.html and server.py, keep the data folder. Your data stays.
  (Columns that moved in the workbook are matched by name; a copy is made before.)

TOOLS INSIDE THE APP
  People and access   a PIN per person, and per sheet who sees it, edits it or has to ask first (off until you use it)
  Input guards        extra checks on what people type, paste, or run with a macro (off until you use them)
  Phone forms         one address per list with big fields; a row typed without Wi-Fi waits and is sent once
  Working in Excel    take a copy and bring it back, or keep one Excel file in this folder in step with the app.
                      It is read when somebody saves it, and written when nobody has it open. It holds every sheet,
                      so whoever can open this folder can read them all.
  This week           what changed, on one page to print

OPTIONS
  python server.py --port 9000      use another port
  python server.py --pin 4821       ask for a PIN before opening the app{{PIN_NOTE}}
  python server.py --owner 7305     ask for this code before a backup is put back
  python server.py --roles-off      switch People and access off, if nobody gets in any more
  python server.py --second-copy E:\Backups    keep every backup in that folder too (instead of second-copy.txt)
  python server.py --no-browser     don't open a browser on this computer when it starts

WITHOUT THE SERVER
  You can also simply open index.html in a browser. It works the same way, but changes are saved in
  that browser only, so nobody else sees them.

KEEP IT SAFE
  Anyone who can reach this computer on the network can open the app, so use it on networks you trust
  (home, office, shop, workshop). Set a PIN to keep it to your team, or switch on People and access to give
  each person their own.

WHAT CAME ACROSS FROM THE WORKBOOK
{{REPORT}}
