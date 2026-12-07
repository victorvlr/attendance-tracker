export type AttendanceStatus = "present" | "absent" | "late";

export interface Student {
  id: string;
  rollNo: string;
  name: string;
}

export interface Classroom {
  id: string;
  name: string;
  students: Student[];
}

// records[classId][YYYY-MM-DD][studentId] = status
export type AttendanceRecords = Record<string, Record<string, Record<string, AttendanceStatus>>>;

export interface AttendanceStore {
  classes: Classroom[];
  records: AttendanceRecords;
}

export interface StudentReportRow {
  student: Student;
  present: number;
  absent: number;
  late: number;
  totalMarked: number;
  percentage: number;
  lowAttendance: boolean;
}

export interface MonthlyReport {
  month: string;
  rows: StudentReportRow[];
  classAverage: number;
}

export function addClass(store: AttendanceStore, name: string, id = `cls-${Date.now()}`): AttendanceStore {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Class name cannot be empty.");
  return {
    ...store,
    classes: [...store.classes, { id, name: trimmed, students: [] }],
  };
}

export function addStudent(
  store: AttendanceStore,
  classId: string,
  rollNo: string,
  name: string,
  id = `stu-${Date.now()}`,
): AttendanceStore {
  const cleanName = name.trim();
  const cleanRoll = rollNo.trim();
  if (!cleanName || !cleanRoll) throw new Error("Roll number and student name are required.");
  return {
    ...store,
    classes: store.classes.map((c) =>
      c.id === classId ? { ...c, students: [...c.students, { id, rollNo: cleanRoll, name: cleanName }] } : c,
    ),
  };
}

export interface CsvImportResult {
  store: AttendanceStore;
  added: number;
  skipped: number;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

export function importStudentsCsv(
  store: AttendanceStore,
  classId: string,
  csvText: string,
  idGen: (index: number) => string = (index) => `stu-${Date.now()}-${index}`,
): CsvImportResult {
  const cls = store.classes.find((c) => c.id === classId);
  if (!cls) throw new Error("Class not found.");
  const existingRolls = new Set(cls.students.map((s) => s.rollNo.trim().toLowerCase()));
  const lines = csvText.split(/\r?\n/);
  const newStudents: Student[] = [];
  let skipped = 0;
  let lineIndex = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cells = parseCsvLine(line);
    const [rollNo = "", name = ""] = cells;
    // Skip a header row like "rollNo,name"
    if (lineIndex === 0 && /^roll/i.test(rollNo) && /^name/i.test(name)) {
      lineIndex++;
      continue;
    }
    lineIndex++;
    if (!rollNo || !name) {
      skipped++;
      continue;
    }
    const key = rollNo.toLowerCase();
    if (existingRolls.has(key)) {
      skipped++;
      continue;
    }
    existingRolls.add(key);
    newStudents.push({ id: idGen(newStudents.length), rollNo, name });
  }
  if (newStudents.length === 0) {
    return { store, added: 0, skipped };
  }
  return {
    store: {
      ...store,
      classes: store.classes.map((c) =>
        c.id === classId ? { ...c, students: [...c.students, ...newStudents] } : c,
      ),
    },
    added: newStudents.length,
    skipped,
  };
}

export function removeStudent(store: AttendanceStore, classId: string, studentId: string): AttendanceStore {
  return {
    ...store,
    classes: store.classes.map((c) =>
      c.id === classId ? { ...c, students: c.students.filter((s) => s.id !== studentId) } : c,
    ),
  };
}

export function markStatus(
  store: AttendanceStore,
  classId: string,
  date: string,
  studentId: string,
  status: AttendanceStatus,
): AttendanceStore {
  const classRec = store.records[classId] || {};
  const dayRec = classRec[date] || {};
  return {
    ...store,
    records: {
      ...store.records,
      [classId]: {
        ...classRec,
        [date]: {
          ...dayRec,
          [studentId]: status,
        },
      },
    },
  };
}

export function markAllPresent(store: AttendanceStore, classId: string, date: string): AttendanceStore {
  const cls = store.classes.find((c) => c.id === classId);
  if (!cls) return store;
  const dayRec: Record<string, AttendanceStatus> = {};
  for (const s of cls.students) {
    dayRec[s.id] = "present";
  }
  return {
    ...store,
    records: {
      ...store.records,
      [classId]: {
        ...(store.records[classId] || {}),
        [date]: dayRec,
      },
    },
  };
}

export function computeMonthlyReport(
  cls: Classroom,
  records: AttendanceRecords,
  monthYYYYMM: string,
  thresholdPct = 75,
): MonthlyReport {
  const classDates = records[cls.id] || {};
  const matchingDates = Object.keys(classDates).filter((d) => d.startsWith(`${monthYYYYMM}-`));

  const rows: StudentReportRow[] = cls.students.map((student) => {
    let present = 0;
    let absent = 0;
    let late = 0;
    for (const d of matchingDates) {
      const status = classDates[d]?.[student.id];
      if (status === "present") present++;
      else if (status === "absent") absent++;
      else if (status === "late") late++;
    }
    const totalMarked = present + absent + late;
    // Count late as attended (or partial 100% present+late) for standard college attendance
    const attended = present + late;
    const percentage = totalMarked > 0 ? Math.round((attended / totalMarked) * 1000) / 10 : 0;
    return {
      student,
      present,
      absent,
      late,
      totalMarked,
      percentage,
      lowAttendance: totalMarked > 0 && percentage < thresholdPct,
    };
  });

  const nonZero = rows.filter((r) => r.totalMarked > 0);
  const classAverage =
    nonZero.length > 0
      ? Math.round((nonZero.reduce((s, r) => s + r.percentage, 0) / nonZero.length) * 10) / 10
      : 0;

  return { month: monthYYYYMM, rows, classAverage };
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportMonthlyReportCsv(cls: Classroom, report: MonthlyReport): string {
  const header = ["Class", "Month", "Roll No", "Student Name", "Present", "Late", "Absent", "Total Marked", "Attendance %"];
  const rows = report.rows.map((r) =>
    [
      cls.name,
      report.month,
      r.student.rollNo,
      r.student.name,
      r.present,
      r.late,
      r.absent,
      r.totalMarked,
      `${r.percentage.toFixed(1)}%`,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}
