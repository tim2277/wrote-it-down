// Plays a MIDI file on recordings of real instruments, then puts them in a hall.
//
//   dotnet run Render-Midi.cs -- <tune.mid> <sample library folder>

using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

// Which instrument plays each MIDI program (the number after %%MIDI program in ABC, counting from 0).
//   Ring   seconds a string sounds on after its written end, as it would with nobody's hand on it
//   Choke  seconds the next pluck of the same string takes to cut the last one off
//   Lead   seconds each note starts early: a recording has a moment of finger noise before the string speaks
Dictionary<int, Instrument> instruments = new()
{
    [46] = new("Programs/02-cithara_barbarica_finger.sfz", Ring: 2.5, Choke: 0.06, Lead: 0.025),
    [45] = new("Programs/04-cithara_barbarica_finger_muted.sfz", Ring: 1.5, Choke: 0.06, Lead: 0.025),
};
const double TimingWobble = 0.012; // seconds, either way
const double LoudnessWobble = 0.1; // a tenth, either way
const int Seed = 7;                // the same seed wobbles the same way every time
const double HallDb = 27;          // how loud the hall is; 30 makes it a cathedral
const int Rate = 44100;

if (args.Length != 2)
{
    Fail("Usage: dotnet run Render-Midi.cs -- <tune.mid> <sample library folder>");
}
string midiPath = args[0], outPath = Path.ChangeExtension(midiPath, ".wav");
List<Note> notes = ReadMidi(midiPath);

// Check the note counts against the score: abcjs drops a voice that is all rests, and the voices after it change instrument.
Dictionary<int, List<Region>> regions = [];
foreach (IGrouping<int, Note> player in notes.GroupBy(n => n.Program))
{
    if (!instruments.TryGetValue(player.Key, out Instrument? instrument))
    {
        Fail($"Nothing plays MIDI program {player.Key}. Add it to the table at the top of Render-Midi.cs, or change %%MIDI program in the ABC.");
    }
    regions[player.Key] = ReadSfz(Path.Combine(args[1], instrument.Sfz));
    Console.WriteLine($"program {player.Key}: {player.Count()} notes on {Path.GetFileName(instrument.Sfz)}");
}

// The human part: nobody plays two notes at exactly the same moment, or equally hard.
Random random = new(Seed);
double[] starts = new double[notes.Count], touch = new double[notes.Count];
for (int i = 0; i < notes.Count; i++)
{
    starts[i] = Math.Max(0, notes[i].On - instruments[notes[i].Program].Lead + (random.NextDouble() * 2 - 1) * TimingWobble);
    touch[i] = 1 + (random.NextDouble() * 2 - 1) * LoudnessWobble;
}

// A string can't ring through its own next pluck. Without this, a repeated note sounds like two strings.
double[] choked = new double[notes.Count];
Dictionary<(int, int), double> nextPluck = [];
for (int i = notes.Count - 1; i >= 0; i--)
{
    choked[i] = nextPluck.GetValueOrDefault((notes[i].Channel, notes[i].Key), double.PositiveInfinity);
    nextPluck[(notes[i].Channel, notes[i].Key)] = starts[i];
}

// Stereo, left and right interleaved, as ffmpeg takes it.
float[] mix = new float[2 * (int)((notes.Max(n => n.Off + instruments[n.Program].Ring) + 1) * Rate)];
Dictionary<string, float[]> recordings = [];
Dictionary<(int, int), int> plucks = [];
for (int i = 0; i < notes.Count; i++)
{
    Note note = notes[i];
    int pluck = plucks.GetValueOrDefault((note.Program, note.Key));
    plucks[(note.Program, note.Key)] = pluck + 1;
    Region region = Pick(regions[note.Program], note, pluck);
    if (!recordings.TryGetValue(region.Sample, out float[]? recording))
    {
        recordings[region.Sample] = recording = Decode(region.Sample);
    }
    double gain = (1 - region.VelocityTracking + region.VelocityTracking * note.Velocity / 127) * Math.Pow(10, region.VolumeDb / 20) * touch[i];
    Play(mix, recording, Math.Pow(2, (note.Key - region.Centre) / 12), starts[i], note.Off, choked[i], instruments[note.Program], gain);
}

// The hall is three seconds of filtered noise dying away, a different noise in each ear, and the mix is convolved with it.
// loudnorm works at 192 kHz and leaves the file there unless it's told otherwise, hence the last -ar.
Ffmpeg(MemoryMarshal.AsBytes<float>(mix).ToArray(),
    "-f", "f32le", "-ar", $"{Rate}", "-ac", "2", "-i", "pipe:0",
    "-f", "lavfi", "-i", $"anoisesrc=d=3.2:c=pink:seed=11:r={Rate}",
    "-f", "lavfi", "-i", $"anoisesrc=d=3.2:c=pink:seed=29:r={Rate}",
    "-filter_complex", $"""
        [1][2]amerge=inputs=2,lowpass=f=4500,highpass=f=120,adelay=25|25,afade=t=in:st=0.025:d=0.015,afade=t=out:st=0.04:d=3.15:curve=exp,aformat=channel_layouts=stereo[hall];
        [0]apad=pad_dur=3.5,asplit[dry][send];
        [send][hall]afir=irnorm=1:irgain=1,volume={HallDb.ToString(CultureInfo.InvariantCulture)}dB[wet];
        [dry][wet]amix=inputs=2:normalize=0,highshelf=f=6000:g=-2,loudnorm=I=-20:TP=-2[out]
        """,
    "-map", "[out]", "-ar", $"{Rate}", "-c:a", "pcm_s24le", outPath);
Console.WriteLine($"wrote {outPath}");

// Round robin: each pluck of a string takes the next recording of it, so a repeated note isn't the same sound twice.
static Region Pick(List<Region> regions, Note note, int pluck)
{
    List<Region> loudEnough = [.. regions.Where(r => note.Velocity >= r.LowVelocity && note.Velocity <= r.HighVelocity)];
    if (loudEnough.Count == 0)
    {
        Fail($"No recording covers velocity {note.Velocity}.");
    }
    int Outside(Region r) => Math.Max(0, Math.Max(r.LowKey - note.Key, note.Key - r.HighKey));

    // Neighbouring ranges can overlap, so the nearest recorded pitch wins, or the takes of two strings would mix.
    Region best = loudEnough.OrderBy(Outside).ThenBy(r => Math.Abs(r.Centre - note.Key)).First();
    if (Outside(best) > 0 && pluck == 0)
    {
        Console.Error.WriteLine($"key {note.Key} is outside the instrument's range, so its nearest string is stretched to reach it");
    }
    List<Region> takes = [.. loudEnough.Where(r => r.LowKey == best.LowKey && r.HighKey == best.HighKey)];
    return takes.Find(r => r.Take == pluck % best.Takes + 1) ?? best;
}

// Adds one note to the mix, at another pitch by reading the recording faster or slower.
static void Play(float[] mix, float[] recording, double speed, double start, double off, double choked, Instrument instrument, double gain)
{
    double ringsOut = off + instrument.Ring, cutOff = choked + instrument.Choke;
    double seconds = Math.Min(Math.Min(ringsOut, cutOff) - start, (recording.Length / 2 - 3) / speed / Rate);
    double fade = Math.Min(seconds, cutOff < ringsOut ? instrument.Choke : 0.4);
    int at = (int)Math.Round(start * Rate), length = (int)(seconds * Rate);
    for (int i = 0; i < length; i++)
    {
        double position = i * speed, volume = gain * Math.Min(1, (seconds - (double)i / Rate) / fade);
        for (int ear = 0; ear < 2; ear++)
        {
            mix[2 * (at + i) + ear] += (float)(volume * Between(recording, (int)position, position % 1, ear));
        }
    }
}

// The sound between two samples, on a curve through four of them (Hermite). A straight line dulls the top end.
static double Between(float[] s, int i, double t, int ear)
{
    double a = s[2 * Math.Max(0, i - 1) + ear], b = s[2 * i + ear], c = s[2 * (i + 1) + ear], d = s[2 * (i + 2) + ear];
    return (((0.5 * (d - a) + 1.5 * (b - c)) * t + a - 2.5 * b + 2 * c - 0.5 * d) * t + 0.5 * (c - a)) * t + b;
}

// The notes of a MIDI file in order, timed in seconds.
static List<Note> ReadMidi(string path)
{
    byte[] b = File.ReadAllBytes(path);
    if (b.Length < 14 || Encoding.ASCII.GetString(b, 0, 4) != "MThd" || b[9] > 1 || b[12] >= 0x80)
    {
        Fail($"{path} isn't a MIDI file this can read (format 0 or 1, timed in beats).");
    }
    int ticksPerBeat = b[12] << 8 | b[13], at = 14;
    List<(long Tick, int MicrosPerBeat)> tempos = [];
    List<(long Tick, int Kind, int Channel, int Key, int Velocity)> events = [];

    int Number()
    {
        int value = 0;
        do
        {
            value = value << 7 | b[at] & 0x7F;
        }
        while (b[at++] >= 0x80);
        return value;
    }

    while (at + 8 <= b.Length)
    {
        int end = at + 8 + (b[at + 4] << 24 | b[at + 5] << 16 | b[at + 6] << 8 | b[at + 7]), first = events.Count, status = 0;
        long tick = 0;
        at += 8;
        while (at < end)
        {
            tick += Number();
            // A missing status byte means the same kind of event as the last one.
            if (b[at] >= 0x80)
            {
                status = b[at++];
            }
            if (status >= 0xF0)
            {
                int type = status == 0xFF ? b[at++] : 0, size = Number();
                if (type == 0x51)
                {
                    tempos.Add((tick, b[at] << 16 | b[at + 1] << 8 | b[at + 2]));
                }
                at += size;
                continue;
            }
            int kind = status >> 4, key = b[at++], velocity = kind is 0xC or 0xD ? 0 : b[at++];
            if (kind is 0x8 or 0x9 or 0xC)
            {
                // A note struck at velocity 0 is a note ending.
                events.Add((tick, kind == 0x9 && velocity == 0 ? 0x8 : kind, status & 15, key, velocity));
            }
        }

        // abcjs sends every voice's choice of instrument to channel 0, whatever channel its notes are on.
        // Left alone, the last voice's instrument would play the first voice's tune, and the rest would play on a piano.
        int[] channels = [.. events.Skip(first).Where(e => e.Kind == 0x9).Select(e => e.Channel).Distinct()];
        for (int i = first; i < events.Count && channels.Length == 1; i++)
        {
            events[i] = events[i] with { Channel = channels[0] };
        }
    }

    double Seconds(long tick)
    {
        double seconds = 0;
        (long from, int micros) = (0, 500_000);
        foreach ((long change, int next) in tempos.OrderBy(t => t.Tick).TakeWhile(t => t.Tick < tick))
        {
            seconds += (change - from) * micros / 1e6 / ticksPerBeat;
            (from, micros) = (change, next);
        }
        return seconds + (tick - from) * micros / 1e6 / ticksPerBeat;
    }

    List<Note> notes = [];
    int[] programs = new int[16];
    Dictionary<(int, int), Queue<(long Tick, int Program, int Velocity)>> sounding = [];
    // At the same tick: the instrument first, then endings, then beginnings, or a repeated note would end itself.
    foreach ((long tick, int kind, int channel, int key, int velocity) in events.OrderBy(e => e.Tick).ThenBy(e => e.Kind == 0xC ? 0 : e.Kind))
    {
        if (kind == 0xC)
        {
            programs[channel] = key;
            continue;
        }
        if (!sounding.TryGetValue((channel, key), out var held))
        {
            sounding[(channel, key)] = held = new();
        }
        if (kind == 0x9)
        {
            held.Enqueue((tick, programs[channel], velocity));
        }
        else if (held.TryDequeue(out var note))
        {
            notes.Add(new Note(channel, note.Program, key, note.Velocity, Seconds(note.Tick), Seconds(tick)));
        }
    }
    if (notes.Count == 0)
    {
        Fail($"{path} has no notes in it.");
    }
    return [.. notes.OrderBy(n => n.On).ThenBy(n => n.Key)];
}

// An sfz is a text file saying which recording answers which key. This reads the part a plucked instrument needs.
static List<Region> ReadSfz(string path)
{
    if (!File.Exists(path))
    {
        Fail($"{path} isn't there. Is the second argument the sample library's top folder?");
    }
    string folder = Path.GetDirectoryName(Path.GetFullPath(path))!;
    string Text(string file) => Regex.Replace(Regex.Replace(File.ReadAllText(file), "//.*", ""),
        "#include\\s+\"(.+?)\"", m => Text(Path.Combine(folder, m.Groups[1].Value.Replace('\\', '/'))));

    string[] levels = ["control", "global", "master", "group", "region"];
    Dictionary<string, string>[] settings = [.. levels.Select(_ => new Dictionary<string, string>())];
    string[] understood = ["sample", "default_path", "key", "lokey", "hikey", "pitch_keycenter", "tune", "transpose", "lovel", "hivel", "seq_length", "seq_position", "volume", "amp_veltrack"];
    SortedSet<string> ignored = [];
    List<Region> regions = [];
    int level = -1;

    void Finish()
    {
        if (level != 4)
        {
            return;
        }
        // A region takes the settings of everything it sits inside, the innermost last.
        Dictionary<string, string> all = [];
        foreach ((string name, string value) in settings.SelectMany(s => s))
        {
            all[name] = value;
        }
        double Value(string name, double otherwise) => all.TryGetValue(name, out string? v) ? Pitch(v) : otherwise;

        // A library can hold two ways of playing the same string and a knob that picks one. Nobody is here to turn the knob,
        // so only what its resting position allows is played. Without this, both sound at once.
        bool switchedOff = all.Keys.Select(k => Regex.Match(k, @"^(lo|hi)cc(\d+)$")).Where(m => m.Success).Any(m =>
            Value("set_cc" + m.Groups[2].Value, 0) is double knob && (m.Groups[1].Value == "lo" ? knob < Value(m.Value, 0) : knob > Value(m.Value, 127)));
        string sample = all.GetValueOrDefault("sample", "*silence");
        if (switchedOff || sample.StartsWith('*'))
        {
            return;
        }
        ignored.UnionWith(all.Keys.Where(k => !understood.Contains(k) && !Regex.IsMatch(k, @"^(lo|hi|set_|label_)cc\d+$")));
        double key = Value("key", 60);
        regions.Add(new Region(
            Path.Combine(folder, (all.GetValueOrDefault("default_path", "") + sample).Replace('\\', '/')),
            (int)Value("lokey", all.ContainsKey("key") ? key : 0), (int)Value("hikey", all.ContainsKey("key") ? key : 127),
            Value("pitch_keycenter", key) - Value("tune", 0) / 100 - Value("transpose", 0),
            (int)Value("lovel", 0), (int)Value("hivel", 127),
            (int)Value("seq_position", 1), (int)Value("seq_length", 1),
            Value("volume", 0), Value("amp_veltrack", 100) / 100));
    }

    // Either a <header>, or a name=value. A value can have spaces in it, so it runs until the next name, header or line.
    foreach (Match m in Regex.Matches(Text(path), @"<(\w+)>|(\w+)=(.*?)(?=\s+\w+=|\s*<|\s*$)", RegexOptions.Multiline))
    {
        if (!m.Groups[1].Success)
        {
            if (level >= 0)
            {
                settings[level][m.Groups[2].Value] = m.Groups[3].Value;
            }
            continue;
        }
        Finish();
        level = Array.IndexOf(levels, m.Groups[1].Value);
        for (int i = Math.Max(level, 0); level >= 0 && i < levels.Length; i++)
        {
            settings[i].Clear();
        }
    }
    Finish();
    if (regions.Count == 0)
    {
        Fail($"{path} has no recordings this can play.");
    }
    if (ignored.Count > 0)
    {
        Console.Error.WriteLine($"{Path.GetFileName(path)}: ignored {string.Join(", ", ignored)}");
    }
    return regions;
}

// A key is written as a number (60) or a name (c4).
static double Pitch(string text)
{
    Match name = Regex.Match(text, @"^([a-gA-G])([#b]?)(-?\d)$");
    return name.Success
        ? "c d ef g a b".IndexOf(char.ToLowerInvariant(text[0])) + (name.Groups[2].Value switch { "#" => 1, "b" => -1, _ => 0 }) + 12 * (int.Parse(name.Groups[3].Value) + 1)
        : double.Parse(text, CultureInfo.InvariantCulture);
}

static float[] Decode(string path) =>
    MemoryMarshal.Cast<byte, float>(Ffmpeg([], "-i", path, "-f", "f32le", "-ar", $"{Rate}", "-ac", "2", "pipe:1")).ToArray();

static byte[] Ffmpeg(byte[] input, params string[] arguments)
{
    ProcessStartInfo info = new("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", .. arguments])
    {
        RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
    };
    using Process ffmpeg = Process.Start(info)!;
    Task<string> errors = ffmpeg.StandardError.ReadToEndAsync();
    try
    {
        ffmpeg.StandardInput.BaseStream.Write(input);
        ffmpeg.StandardInput.Close();
    }
    catch (IOException)
    {
        // ffmpeg gave up before taking all of it. Its exit code and its own words, below, say why.
    }
    using MemoryStream output = new();
    ffmpeg.StandardOutput.BaseStream.CopyTo(output);
    ffmpeg.WaitForExit();
    if (ffmpeg.ExitCode != 0)
    {
        Fail($"ffmpeg failed: {errors.Result}");
    }
    return output.ToArray();
}

[DoesNotReturn]
static void Fail(string message)
{
    Console.Error.WriteLine(message);
    Environment.Exit(1);
}

record Instrument(string Sfz, double Ring, double Choke, double Lead);

record Note(int Channel, int Program, int Key, int Velocity, double On, double Off);

/// <param name="Centre">The key at which the recording plays at its own speed, tuning included.</param>
record Region(string Sample, int LowKey, int HighKey, double Centre, int LowVelocity, int HighVelocity, int Take, int Takes, double VolumeDb, double VelocityTracking);
