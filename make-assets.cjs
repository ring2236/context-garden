const fs = require("fs"),
  icons = require("lucide"),
  sharp = require("sharp");
const names =
  "Search Plus BookOpen Leaf House Clock3 Library Layers3 Inbox History NotebookPen Sparkles Sprout Settings2 Settings FolderOpen Download Upload UploadCloud FileText ChevronRight ChevronLeft ArrowRight ArrowUpRight ArrowLeft Check CheckCheck X Trash2 Pencil Pause Play RefreshCw CalendarDays CalendarRange Cloud CloudCheck Ellipsis MoreHorizontal Boxes CircleHelp CircleCheck CircleAlert CheckCircle2 Copy FileJson ExternalLink HardDrive GitCommitHorizontal GitBranch GitFork BookMarked Folder FolderGit2 Clipboard ClipboardCheck ShieldCheck Shield Eye EyeOff Star Target Lightbulb Bookmark ListFilter Filter SlidersHorizontal PlusCircle ChartNoAxesColumn ChartColumn CalendarClock Quote ChevronDown ArrowDownToLine CirclePlus MessageSquare Link2 FileArchive List LayoutGrid TriangleAlert Languages Globe Monitor Smartphone Terminal SquareTerminal PenLine SquarePen Keyboard Minus Folders SquareArrowOutUpRight PackageOpen ScanText PanelLeft PanelRight Sparkle Feather Wifi WifiOff Flower2 TreeDeciduous CalendarCheck2 FileUp EllipsisVertical CheckSquare Square RotateCcw MapPin Save AlarmClock CloudCog Puzzle CircleDot Sun Moon Archive NotebookTabs UserRound ListChecks LockKeyhole Rows3 ChevronUp ScrollText Timer Compass BookOpenText Calendar Heart Circle DashedLine Layers Cable Hash ArrowUpNarrowWide ArrowDownWideNarrow Send ArchiveRestore Tag".split(
    " ",
  );
let out = {};
for (let name of names)
  if (icons[name])
    out[name] = icons[name]
      .map(
        ([tag, o]) =>
          "<" +
          tag +
          " " +
          Object.entries(o)
            .filter(([k]) => k !== "key")
            .map(([k, v]) => k + '="' + v + '"')
            .join(" ") +
          "/>",
      )
      .join("");
fs.writeFileSync("Web/icons.js", "const GLYPHS=" + JSON.stringify(out) + ";\n");
fs.mkdirSync("App.iconset", { recursive: true });
(async () => {
  for (let size of [16, 32, 128, 256, 512])
    for (let res of [1, 2]) {
      const s = size * res,
        inset = Math.round(s * 0.09),
        core = s - 2 * inset;
      await sharp("Web/brand.svg", { density: 1024 })
        .resize(core, core)
        .extend({ top: inset, bottom: inset, left: inset, right: inset, background: "#00000000" })
        .png()
        .toFile("App.iconset/icon_" + size + "x" + size + (res === 2 ? "@2x" : "") + ".png");
    }
})();
process.once("beforeExit", () => {
  const tags = ["icp4", "ic11", "icp5", "ic12", "ic07", "ic13", "ic08", "ic14", "ic09", "ic10"];
  const pack = (name, data) => {
    let b = Buffer.alloc(8);
    b.write(name);
    b.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([b, data]);
  };
  const parts = [];
  for (let n of [16, 32, 128, 256, 512])
    for (let res of [1, 2])
      parts.push(
        pack(
          tags.shift(),
          fs.readFileSync("App.iconset/icon_" + n + "x" + n + (res === 2 ? "@2x" : "") + ".png"),
        ),
      );
  fs.writeFileSync("App.icns", pack("icns", Buffer.concat(parts)));
});
