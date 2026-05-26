/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Plus,
  Trash2,
  Printer,
  Download,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Edit2,
  UserPlus,
  FileText,
  RefreshCw,
  SlidersHorizontal,
  ArrowRightLeft,
  QrCode,
  Info,
  Calendar,
  ClipboardList,
  Check,
  Users,
  Utensils,
  LogOut,
  Upload,
  Award
} from 'lucide-react';
import { Student, ClearanceStatus, BoardingStatus } from './types.ts';
import { getStudents, saveStudents, SCHOOL_CLASSES, INITIAL_STUDENTS } from './data.ts';
import { 
  loadStudentsFromFirestore, 
  saveStudentsToFirestore, 
  loadBrandingFromFirestore, 
  saveBrandingToFirestore, 
  deleteBrandingFromFirestore 
} from './lib/firebaseStore.ts';
import { ensureSignedIn } from './lib/firebase.ts';
import ClearanceCard from './components/ClearanceCard.tsx';
import BulkPhotoMatcher from './components/BulkPhotoMatcher.tsx';
import SchoolLogo, { DEFAULT_SCHOOL_LOGO } from './components/SchoolLogo.tsx';
import { generateClearancePdf } from './utils/pdfGenerator.ts';
import { removeLogoBackground, processStudentPhoto } from './utils/imageProcessor.ts';

const FILTERS_LIST = [
  { id: 'studio', name: 'Studio Auto', desc: 'Default studio grade exposure & skin smoothing' },
  { id: 'vibrant', name: 'Vibrant Accent', desc: 'Warm illumination with boosted color pop' },
  { id: 'warm', name: 'Warm Golden', desc: 'Rich golden-hour glow correction' },
  { id: 'cool', name: 'Corporate Cool', desc: 'Professional crisp cool temperature tint' },
  { id: 'classic-bw', name: 'Classic B&W', desc: 'High contrast aesthetic monochrome' },
  { id: 'soft-matte', name: 'Soft Matte', desc: 'Low contrast, lifted shadows film look' },
  { id: 'crisp-high', name: 'Crisp High', desc: 'Enhanced clarity & micro-contrast edges' }
];

function normalizeGradeClass(input: string): string {
  const clean = input.trim().toLowerCase().replace(/\s+/g, ' ');
  
  // Try to match Senior numbers: e.g. "s1 a", "senior 1 a", "s.1 a", "s1a"
  const sMatch = clean.match(/^(?:s|senior|s\.)\s*([1-6])\s*(a|b|c|arts|science|sciences)?$/);
  if (sMatch) {
    const num = sMatch[1];
    let stream = sMatch[2] || '';
    
    if (stream.includes('arts')) {
      stream = 'Arts';
    } else if (stream.includes('science')) {
      stream = 'Sciences';
    } else {
      stream = stream.toUpperCase();
    }
    
    if (['1', '2', '3', '4'].includes(num)) {
      if (!stream || !['A', 'B', 'C'].includes(stream)) {
        stream = 'A';
      }
      return `S.${num} ${stream}`;
    } else if (['5', '6'].includes(num)) {
      if (!stream || !['Arts', 'Sciences'].includes(stream)) {
        stream = 'Sciences';
      }
      return `S.${num} ${stream}`;
    }
  }
  
  // Direct match lookup
  const matched = SCHOOL_CLASSES.find(sc => sc.toLowerCase() === clean);
  if (matched) return matched;
  
  return SCHOOL_CLASSES[0]; // fallback
}

export default function App() {
  // --- STATE DECLARATIONS ---
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  
  // Dual-Level System Modes
  const [activeLevel, setActiveLevel] = useState<'master' | 'selective'>('master');

  // Level 2 Selective Printing Session State (Isolated temporary print list)
  const [selectiveInputText, setSelectiveInputText] = useState<string>('');
  const [selectiveFileError, setSelectiveFileError] = useState<string | null>(null);
  const [selectiveParsedRowsCount, setSelectiveParsedRowsCount] = useState<number>(0);
  const [selectiveUnmatchedRows, setSelectiveUnmatchedRows] = useState<string[]>([]);
  const [selectiveMatchedIds, setSelectiveMatchedIds] = useState<string[]>([]);
  const [selectiveSelectedIds, setSelectiveSelectedIds] = useState<string[]>([]);
  const [selectiveSearchQuery, setSelectiveSearchQuery] = useState<string>('');
  const [schoolLogo, setSchoolLogo] = useState<string | null>(() => {
    return localStorage.getItem('clearance_printer_school_logo') || DEFAULT_SCHOOL_LOGO;
  });
  
  // Filtering & Search
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterClass, setFilterClass] = useState<string>('All');
  const [filterClearance, setFilterClearance] = useState<string>('All'); // 'All' | 'Cleared' | 'Hold'
  const [filterBoarding, setFilterBoarding] = useState<string>('All');
  const [sortBy, setSortBy] = useState<string>('name');
  const [viewMode, setViewMode] = useState<'list' | 'board'>('board');
  const [activeBoardClass, setActiveBoardClass] = useState<string>('S.1');
  const [selectedStreamForQueue, setSelectedStreamForQueue] = useState<string>('A');

  // Multi-Student Importer
  const [showBulkImporter, setShowBulkImporter] = useState<boolean>(false);
  const [showBulkPhotoMatcher, setShowBulkPhotoMatcher] = useState<boolean>(false);
  const [bulkInput, setBulkInput] = useState<string>('');
  const [bulkImportError, setBulkImportError] = useState<string | null>(null);

  // Single Student Editor Drawer/Modal
  const [showFormModal, setShowFormModal] = useState<boolean>(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [formInputs, setFormInputs] = useState<Omit<Student, 'id'>>({
    adminNo: '',
    name: '',
    gender: 'Male',
    gradeClass: SCHOOL_CLASSES[0],
    boardingStatus: 'Boarder',
    isCleared: true,
    remarks: '',
    photo: undefined
  });

  // Real-time Photo Adjustment Panel States
  const [photoRaw, setPhotoRaw] = useState<string | null>(null);
  const [photoZoom, setPhotoZoom] = useState<number>(1.0);
  const [photoPanX, setPhotoPanX] = useState<number>(0);
  const [photoPanY, setPhotoPanY] = useState<number>(0);
  const [photoWhiten, setPhotoWhiten] = useState<number>(45);
  const [photoAutoCenter, setPhotoAutoCenter] = useState<boolean>(true);
  const [photoFilter, setPhotoFilter] = useState<string>('studio');
  const [isPhotoProcessing, setIsPhotoProcessing] = useState<boolean>(false);

  // Monitor adjusters and re-process the photo raw into high fidelity cropped/whitened state
  useEffect(() => {
    if (!photoRaw) return;
    
    let isCurrent = true;
    const triggerProcess = async () => {
      setIsPhotoProcessing(true);
      try {
        const processed = await processStudentPhoto(photoRaw, {
          zoom: photoZoom,
          offsetX: photoPanX,
          offsetY: photoPanY,
          whitenIntensity: photoWhiten,
          autoCenter: photoAutoCenter,
          filter: photoFilter
        });
        if (isCurrent) {
          setFormInputs(prev => ({ ...prev, photo: processed }));
        }
      } catch (err) {
        console.error("Portrait processing failed dynamically:", err);
      } finally {
        if (isCurrent) {
          setIsPhotoProcessing(false);
        }
      }
    };

    // Debounce slightly to maintain raw frame refresh rates during rapid slider drags
    const timer = setTimeout(triggerProcess, 50);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [photoRaw, photoZoom, photoPanX, photoPanY, photoWhiten, photoAutoCenter, photoFilter]);

  // Selector Count widget (Bursar requested count queuing)
  const [queueCountInput, setQueueCountInput] = useState<number>(5);
  const [queueSuccessMessage, setQueueSuccessMessage] = useState<string | null>(null);

  // Active Card Preview Panel state
  const [previewStudentId, setPreviewStudentId] = useState<string>('');
  const [previewCardSide, setPreviewCardSide] = useState<'front' | 'back' | 'payment' | 'both'>('both');

  // Scanner Simulator Screen Modal (Mobile pass)
  const [scanModeStudent, setScanModeStudent] = useState<Student | null>(null);

  // PDF Generation spinner tracking
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number } | null>(null);
  const [pdfLayoutMode, setPdfLayoutMode] = useState<'front-back-paired' | 'printable-grid'>('front-back-paired');
  const [printSide, setPrintSide] = useState<'front' | 'back' | 'both'>('both');

  // Database loading state
  const [isDbLoading, setIsDbLoading] = useState<boolean>(true);

  // --- PERSISTENCE LOADER & LOGO COMPATIBILITY CLEANER ---
  useEffect(() => {
    const initDb = async () => {
      try {
        setIsDbLoading(true);
        // Step 1: Ensure user is signed in to authorize operations
        await ensureSignedIn();
        
        // Step 2: Load School Logo branding from Cloud Firestore first to detect first-run
        const branding = await loadBrandingFromFirestore();
        let isFirstRun = false;
        
        if (branding && branding.logo) {
          setSchoolLogo(branding.logo);
        } else {
          isFirstRun = true;
          // Fallback check on old local storage transitions
          const localLogo = localStorage.getItem('clearance_printer_school_logo');
          if (localLogo) {
            setSchoolLogo(localLogo);
            await saveBrandingToFirestore(localLogo, true);
          } else {
            setSchoolLogo(DEFAULT_SCHOOL_LOGO);
            await saveBrandingToFirestore(DEFAULT_SCHOOL_LOGO, false);
          }
        }

        // Step 3: Fetch students from real-time cloud database
        let dbStudents = await loadStudentsFromFirestore();
        if (isFirstRun && (!dbStudents || dbStudents.length === 0)) {
          // If a new database has just been initialized with no branding or students,
          // seed with original INITIAL_STUDENTS to preserve default demo view.
          await saveStudentsToFirestore(INITIAL_STUDENTS);
          dbStudents = INITIAL_STUDENTS;
        }
        
        const finalStudents = dbStudents || [];
        setStudents(finalStudents);
        if (finalStudents.length > 0) {
          setPreviewStudentId(finalStudents[0].id);
        }
      } catch (err) {
        console.error("Critical database connection/handshake failure:", err);
        // Fallback to local storage on complete failure
        const localStudents = getStudents();
        setStudents(localStudents);
        if (localStudents.length > 0) {
          setPreviewStudentId(localStudents[0].id);
        }
        const localLogo = localStorage.getItem('clearance_printer_school_logo') || DEFAULT_SCHOOL_LOGO;
        setSchoolLogo(localLogo);
      } finally {
        setIsDbLoading(false);
      }
    };

    initDb();
  }, []);

  const handleSaveAndSync = async (updatedList: Student[]) => {
    setStudents(updatedList);
    // Sync local Storage as instant local offset redundancy
    saveStudents(updatedList);
    
    // Commit asynchronously to Cloud Database
    try {
      await saveStudentsToFirestore(updatedList);
    } catch (err) {
      console.error("Failed to commit student list update to Firestore:", err);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 1.2 * 1024 * 1024) {
      alert("Strict size limit: please upload an image smaller than 1.2MB for upload safety.");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      
      // Instantly run high-precision background removal to discard white outer box
      removeLogoBackground(base64String, 45).then(async (cleanedLogo) => {
        setSchoolLogo(cleanedLogo);
        localStorage.setItem('clearance_printer_school_logo', cleanedLogo);
        localStorage.setItem('clearance_printer_school_logo_cleaned_v2', 'true');
        
        try {
          await saveBrandingToFirestore(cleanedLogo, true);
        } catch (err) {
          console.error("Cloud database branding write failed:", err);
        }
      }).catch(async (err) => {
        console.warn("Failed background removal, using original:", err);
        setSchoolLogo(base64String);
        localStorage.setItem('clearance_printer_school_logo', base64String);
        
        try {
          await saveBrandingToFirestore(base64String, false);
        } catch (dbErr) {
          console.error("Cloud database branding write failed:", dbErr);
        }
      });
    };
    reader.onerror = () => {
      alert("Trouble parsing image. Try another standard PNG/JPG image.");
    };
    reader.readAsDataURL(file);
  };

  const handleResetLogo = async () => {
    setSchoolLogo(DEFAULT_SCHOOL_LOGO);
    localStorage.removeItem('clearance_printer_school_logo');
    localStorage.removeItem('clearance_printer_school_logo_cleaned_v2');
    
    try {
      await deleteBrandingFromFirestore();
    } catch (err) {
      console.error("Cloud database branding reset failed:", err);
    }
  };

  // --- EXTRACT UNIQUE CLASSES FOR FILTER DROPDOWN ---
  const uniqueClassesList = useMemo(() => {
    return ['All', ...SCHOOL_CLASSES];
  }, []);

  // --- FILTERED AND SORTED STUDENTS ---
  const filteredStudents = useMemo(() => {
    return students
      .filter((s) => {
        const matchesQuery =
          s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.adminNo.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.gradeClass.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesClass = filterClass === 'All' || s.gradeClass === filterClass;
        const matchesClearance =
          filterClearance === 'All' ||
          (filterClearance === 'Cleared' && s.isCleared) ||
          (filterClearance === 'Hold' && !s.isCleared);
        const matchesBoarding = filterBoarding === 'All' || s.boardingStatus === filterBoarding;

        return matchesQuery && matchesClass && matchesClearance && matchesBoarding;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'adminNo') return a.adminNo.localeCompare(b.adminNo);
        if (sortBy === 'gradeClass') return a.gradeClass.localeCompare(b.gradeClass);
        return 0;
      });
  }, [students, searchQuery, filterClass, filterClearance, filterBoarding, sortBy]);

  // Selected Student Object references
  const selectedStudentsData = useMemo(() => {
    if (activeLevel === 'master') {
      return students.filter((s) => selectedIds.includes(s.id));
    } else {
      return students.filter((s) => selectiveMatchedIds.includes(s.id) && selectiveSelectedIds.includes(s.id));
    }
  }, [students, activeLevel, selectedIds, selectiveMatchedIds, selectiveSelectedIds]);

  const activePreviewStudent = useMemo(() => {
    if (activeLevel === 'master') {
      return students.find((s) => s.id === previewStudentId) || students[0] || null;
    } else {
      const matched = students.filter((s) => selectiveMatchedIds.includes(s.id));
      return matched.find((s) => s.id === previewStudentId) || matched[0] || null;
    }
  }, [students, activeLevel, previewStudentId, selectiveMatchedIds]);

  // Dynamically computed list of registered stream names
  const dynamicStreamOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      const parts = (s.gradeClass || '').trim().split(/\s+/);
      const stream = parts.slice(1).join(' ');
      if (stream) set.add(stream);
    });
    // Add defaults to ensure they are available even on fresh load
    ['A', 'B', 'C', 'Arts', 'Sciences'].forEach((x) => set.add(x));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [students]);

  // --- STATS COMPUTATION ---
  const stats = useMemo(() => {
    const total = students.length;
    if (total === 0) return { total: 0, clearedCount: 0, balanceCount: 0, selectCount: 0, clearedPct: 0 };
    const clearedCount = students.filter((s) => s.isCleared).length;
    const balanceCount = total - clearedCount;
    const selectCount = activeLevel === 'master' ? selectedIds.length : selectiveSelectedIds.length;
    return {
      total,
      clearedCount,
      balanceCount,
      selectCount,
      clearedPct: Math.round((clearedCount / total) * 100),
    };
  }, [students, selectedIds, selectiveSelectedIds, activeLevel]);

  // --- LEVEL 2 (SELECTIVE PRINTING) MATCHED FILTERED LIST ---
  const filteredSelectiveStudents = useMemo(() => {
    return students
      .filter((s) => selectiveMatchedIds.includes(s.id))
      .filter((s) => {
        if (!selectiveSearchQuery.trim()) return true;
        const query = selectiveSearchQuery.toLowerCase();
        return (
          s.name.toLowerCase().includes(query) ||
          s.adminNo.toLowerCase().includes(query) ||
          s.gradeClass.toLowerCase().includes(query)
        );
      });
  }, [students, selectiveMatchedIds, selectiveSearchQuery]);

  // Cascading Auto-Matching Algorithm (Level 2)
  const handleRunAutoMatch = (inputTextContent: string) => {
    setSelectiveFileError(null);
    if (!inputTextContent.trim()) {
      alert("Please paste some student names or admission numbers first.");
      return;
    }

    const lines = inputTextContent
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const matchedIds: string[] = [];
    const unmatched: string[] = [];

    lines.forEach((line) => {
      // Split line using comma, tab, or pipe in case multiple columns pasted
      const parts = line.split(/[,\t|]+/).map((p) => p.trim()).filter((p) => p.length > 0);
      let matchedStudent: Student | null = null;

      for (const s of students) {
        const studentAdmin = s.adminNo.toLowerCase().trim();
        const studentName = s.name.toLowerCase().trim();

        // 1. Exact admin code match
        const matchAdminExactly = parts.some(p => p.toLowerCase() === studentAdmin) || line.toLowerCase() === studentAdmin;
        if (matchAdminExactly) {
          matchedStudent = s;
          break;
        }

        // 2. Exact name match
        const matchNameExactly = parts.some(p => p.toLowerCase() === studentName) || line.toLowerCase() === studentName;
        if (matchNameExactly) {
          matchedStudent = s;
          break;
        }

        // 3. Substring check
        const lineLower = line.toLowerCase();
        if (lineLower.includes(studentAdmin) || studentAdmin.includes(lineLower)) {
          matchedStudent = s;
          break;
        }
        if (lineLower.includes(studentName) || studentName.includes(lineLower)) {
          matchedStudent = s;
          break;
        }
      }

      if (matchedStudent) {
        if (!matchedIds.includes(matchedStudent.id)) {
          matchedIds.push(matchedStudent.id);
        }
      } else {
        unmatched.push(line);
      }
    });

    setSelectiveMatchedIds(matchedIds);
    setSelectiveUnmatchedRows(unmatched);
    setSelectiveSelectedIds(matchedIds); // Automatically pre-select all matches for the print queue!
    setSelectiveParsedRowsCount(lines.length);

    if (matchedIds.length > 0) {
      setPreviewStudentId(matchedIds[0]);
    } else {
      alert("No matched students were found in the Master Database. Double check spellings or registration IDs.");
    }
  };

  const handleSelectiveFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSelectiveFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      setSelectiveFileError("File too large. Maximum size is 2MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        setSelectiveInputText(text);
        handleRunAutoMatch(text);
      }
    };
    reader.onerror = () => {
      setSelectiveFileError("Error reading file.");
    };
    reader.readAsText(file);
  };

  const handleResetSelectiveSession = () => {
    setSelectiveInputText('');
    setSelectiveMatchedIds([]);
    setSelectiveUnmatchedRows([]);
    setSelectiveSelectedIds([]);
    setSelectiveParsedRowsCount(0);
    setSelectiveSearchQuery('');
    setSelectiveFileError(null);
  };

  // --- BURSAR'S ADVANCED QUEUE SELECTOR ---
  // Select first N matching students from active filtered lists
  const handleSelectFirstN = (n: number) => {
    const count = Math.min(n, filteredStudents.length);
    if (count === 0) {
      setQueueSuccessMessage("No matching students found to queue. Check filters.");
      setTimeout(() => setQueueSuccessMessage(null), 5000);
      return;
    }
    const firstNIds = filteredStudents.slice(0, count).map((s) => s.id);
    setSelectedIds(firstNIds);
    setQueueSuccessMessage(`Successfully queued ${count} student passes! Press the export buttons to start printing.`);
    setTimeout(() => setQueueSuccessMessage(null), 7000);
  };

  // --- BATCH STATUS MODIFIER ---
  const handleBulkUpdate = (cleared: boolean) => {
    if (selectedIds.length === 0) return;
    const dateToday = new Date().toISOString().split('T')[0];

    const updated = students.map((s) => {
      if (selectedIds.includes(s.id)) {
        return {
          ...s,
          isCleared: cleared,
          gateClearanceDate: cleared ? dateToday : undefined,
          mealsClearanceDate: cleared ? dateToday : undefined,
        };
      }
      return s;
    });

    handleSaveAndSync(updated);
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setFilterClass('All');
    setFilterClearance('All');
    setFilterBoarding('All');
  };

  // --- INDIVIDUAL ROW QUICK ACCENT TOGGLERS ---
  const toggleRowStatus = (id: string) => {
    const today = new Date().toISOString().split('T')[0];
    const updated = students.map((s) => {
      if (s.id === id) {
        const next = !s.isCleared;
        return {
          ...s,
          isCleared: next,
          gateClearanceDate: next ? today : undefined,
          mealsClearanceDate: next ? today : undefined,
        };
      }
      return s;
    });
    handleSaveAndSync(updated);
  };

  // --- INDIVIDUAL DELETE STUDENT ---
  const handleDeleteStudent = (id: string) => {
    const updated = students.filter((s) => s.id !== id);
    setSelectedIds((prev) => prev.filter((item) => item !== id));
    handleSaveAndSync(updated);
    if (previewStudentId === id && updated.length > 0) {
      setPreviewStudentId(updated[0].id);
    }
  };

  // --- BATCH DELETE SELECTED ---
  const handleDeleteSelected = () => {
    const updated = students.filter((s) => !selectedIds.includes(s.id));
    setSelectedIds([]);
    handleSaveAndSync(updated);
  };

  // --- ADD / CHANGE SINGLE STUDENT RECOGNITION ---
  const handleOpenAddForm = () => {
    setEditingStudent(null);
    setFormInputs({
      adminNo: `ADM-2026-${(students.length + 1).toString().padStart(3, '0')}`,
      name: '',
      gender: 'Male',
      gradeClass: SCHOOL_CLASSES[0],
      boardingStatus: 'Boarder',
      isCleared: true,
      remarks: '',
      photo: undefined
    });
    setPhotoRaw(null);
    setPhotoZoom(1.0);
    setPhotoPanX(0);
    setPhotoPanY(0);
    setPhotoWhiten(45);
    setPhotoAutoCenter(true);
    setPhotoFilter('studio');
    setShowFormModal(true);
  };

  const handleOpenEditForm = (student: Student) => {
    setEditingStudent(student);
    setFormInputs({
      adminNo: student.adminNo,
      name: student.name,
      gender: student.gender || 'Male',
      gradeClass: student.gradeClass,
      boardingStatus: student.boardingStatus,
      isCleared: student.isCleared,
      remarks: student.remarks || '',
      photo: student.photo
    });
    setPhotoRaw(student.photo || null);
    setPhotoZoom(1.0);
    setPhotoPanX(0);
    setPhotoPanY(0);
    setPhotoWhiten(student.photo ? 0 : 45);
    setPhotoAutoCenter(false);
    setPhotoFilter('studio');
    setShowFormModal(true);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formInputs.name.trim()) {
      alert('Student Name is required.');
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    let updatedList: Student[] = [];

    if (editingStudent) {
      // Edit mode
      updatedList = students.map((s) => {
        if (s.id === editingStudent.id) {
          return {
            ...s,
            ...formInputs,
            gateClearanceDate: formInputs.isCleared ? (s.gateClearanceDate || today) : undefined,
            mealsClearanceDate: formInputs.isCleared ? (s.mealsClearanceDate || today) : undefined,
          };
        }
        return s;
      });
    } else {
      // Add mode
      const newStudent: Student = {
        id: `stud-${Date.now()}`,
        ...formInputs,
        gateClearanceDate: formInputs.isCleared ? today : undefined,
        mealsClearanceDate: formInputs.isCleared ? today : undefined,
      };
      updatedList = [...students, newStudent];
    }

    handleSaveAndSync(updatedList);
    setShowFormModal(false);
    setEditingStudent(null);
  };

  // --- INTUITIVE COOPERATIVE BULK SPREADSHEET IMPORTER ---
  // Accepts tab-separated, CSV, or human-delimited lines (comma or pipe)
  const handleBulkImport = () => {
    setBulkImportError(null);
    if (!bulkInput.trim()) {
      setBulkImportError('Roster input field is empty.');
      return;
    }

    const rows = bulkInput.split('\n');
    const parsedStudents: Student[] = [];
    const today = new Date().toISOString().split('T')[0];

    // Default indices based on typical column distribution
    let nameIdx = 0;
    let classIdx = 1;
    let adminIdx = 2;
    let boardingIdx = 3;
    let genderIdx = 4;
    
    let startRow = 0;

    if (rows.length > 0) {
      const firstLineParts = rows[0].split(/[,\t|]+/);
      const isHeader = firstLineParts.some((part) => {
        const lp = part.toLowerCase().trim();
        return (
          lp === 'name' ||
          lp === 'student' ||
          lp === 'full name' ||
          lp === 'class' ||
          lp === 'grade' ||
          lp === 'gender' ||
          lp === 'sex' ||
          lp === 'admin' ||
          lp === 'admin no' ||
          lp === 'id' ||
          lp === 'boarding' ||
          lp === 'boarding status'
        );
      });

      if (isHeader) {
        // Skip header line and map dynamic columns based on exact metadata headings
        startRow = 1;
        firstLineParts.forEach((part, idx) => {
          const lp = part.toLowerCase().trim();
          if (lp.includes('name') || lp === 'student') {
            nameIdx = idx;
          } else if (lp.includes('class') || lp.includes('grade') || lp.includes('form')) {
            classIdx = idx;
          } else if (lp.includes('admin') || lp.includes('id') || lp.includes('no') || lp.includes('number')) {
            adminIdx = idx;
          } else if (lp.includes('board') || lp.includes('hostel') || lp.includes('status')) {
            boardingIdx = idx;
          } else if (lp.includes('gender') || lp.includes('sex')) {
            genderIdx = idx;
          }
        });
      }
    }

    for (let i = startRow; i < rows.length; i++) {
      const line = rows[i].trim();
      if (!line) continue;

      // Split line using comma, tab, or pipe
      let parts = line.split(/[,\t|]+/);
      if (parts.length <= nameIdx || parts[nameIdx].trim() === '') {
        continue;
      }

      const name = parts[nameIdx].trim();
      const gradeClass = parts[classIdx] ? normalizeGradeClass(parts[classIdx]) : 'S.4 A';
      
      // Auto-generate admin no or read from parts
      const customNo = parts[adminIdx] && parts[adminIdx].trim().length > 3 
        ? parts[adminIdx].trim() 
        : `ADM-2026-${(students.length + parsedStudents.length + 1).toString().padStart(3, '0')}`;
      
      // Parse Boarder schema
      let boarding: BoardingStatus = 'Boarder';
      if (parts[boardingIdx] && parts[boardingIdx].toLowerCase().includes('day')) {
        boarding = 'Day Scholar';
      }

      let gender: 'Male' | 'Female' = 'Male';
      if (parts[genderIdx] && (parts[genderIdx].toLowerCase().trim() === 'female' || parts[genderIdx].toLowerCase().trim() === 'f')) {
        gender = 'Female';
      } else {
        const nameLower = name.toLowerCase();
        // High coverage regex matching typical female names, biblicals & regional Ganda/Ugandan female indicators
        const femalePatterns = /\b(sarah|chipo|fatima|priya|aminata|mercy|tendai|rachel|racheal|reachel|rachele|mary|maria|marie|mariam|mariama|jane|grace|joyce|esther|ruth|doris|alice|beatrice|florence|rose|agnes|helen|evelyn|margaret|anne|anna|lucy|milly|clara|fiona|irene|gloria|winifred|judith|lillian|patricia|hannah|sharon|naomi|rebecca|miriam|tabitha|deborah|priscilla|phoebe|lydia|peace|hope|charity|faith|joy|providence|patience|comfort|blessing|vicky|victoria|elizabeth|edith|damaris|lynda|linda|brenda|shiela|sheila|tracy|stella|anitah|anita|dorcus|diana|daisy|jackline|jacqueline|daphine|daphne|peninah|proscoviya|proscovia|mrs|miss|lady|female|queen|hadassah|abigail|sandra|favour|loice|milika|naiga|nakato|babirye|namubiru|nankya|najjuma|nakanwagi|nakazibwe|namaganda|nsubuga|nanfuka|namutebi|nambi|nakasi|namara|natukunda|tumusiime|kemigisha|atukwatse|ankunda|kyomugisha|arinda|karungi|kabasinguzi|atwooki|abwooli|katusiime|asimwe|asiimwe|mbabazi|akiteng|amaro|apio|aceng|atyo|akello|awor|aber|anena|alomol|akurut|asijo|adong|alanyo|amit|akoli|among|amulen|aspen|rehema|hadija|fatuma|asha|zara|halima|shifa|mariana|zahra|layla|amina|yasmin|safia|zainab|khadija|rukayah|nuru|muna|warda|nadia|fatma|leila)\b/i;
        if (femalePatterns.test(nameLower)) {
          gender = 'Female';
        }
      }

      parsedStudents.push({
        id: `stud-bulk-${Date.now()}-${i}`,
        adminNo: customNo,
        name,
        gender,
        gradeClass,
        boardingStatus: boarding,
        isCleared: true,
        gateClearanceDate: today,
        mealsClearanceDate: today,
        remarks: 'Batch imported via roster paste.'
      });
    }

    if (parsedStudents.length > 0) {
      const newList = [...students, ...parsedStudents];
      handleSaveAndSync(newList);
      setBulkInput('');
      setShowBulkImporter(false);
      alert(`Successfully registered ${parsedStudents.length} students in Term 2 database!`);
    }
  };

  // --- TRIGGER NATIVE BROWSER PRINT DIALOG ---
  const handleTriggerWebPrint = () => {
    if (selectedStudentsData.length === 0) {
      alert('Please check/select at least one student card to queue for printing.');
      return;
    }
    window.print();
  };

  // --- DOWNLOAD HIGH FIDELITY VECTOR PDF ---
  const handleTriggerPdfExport = async () => {
    if (selectedStudentsData.length === 0) {
      alert('Please select at least one student to export.');
      return;
    }

    setIsGeneratingPdf(true);
    setPdfProgress({ current: 0, total: selectedStudentsData.length });

    // Micro setTimeout wrapper so DOM updates loader graphic state cleanly
    setTimeout(async () => {
      try {
        const doc = await generateClearancePdf({
          layoutMode: pdfLayoutMode,
          students: selectedStudentsData,
          onProgress: (current, total) => {
            setPdfProgress({ current, total });
          },
          schoolLogoBase64: schoolLogo,
          printSide: printSide,
        });

        const filename = `clearance-cards-${pdfLayoutMode}-${new Date().toISOString().split('T')[0]}.pdf`;
        doc.save(filename);
      } catch (e) {
        console.error('Vector PDF generation crashed:', e);
        alert('An issue occurred during PDF generation. Please try browser printing.');
      } finally {
        setIsGeneratingPdf(false);
        setPdfProgress(null);
      }
    }, 150);
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col font-sans select-none antialiased">
      {/* HEADER NAVBAR */}
      <header className="no-print bg-slate-950 border-b border-slate-800 shrink-0 px-4 py-4 md:px-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3">
          <div className="relative p-1 bg-slate-900/45 rounded-lg border border-slate-800 shrink-0 shadow-inner">
            <SchoolLogo className="w-12 h-12" logoBase64={schoolLogo} />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-100 uppercase tracking-tight">Term 2 Student Clearance</h1>
            <p className="text-xs text-slate-400 mt-0.5">ST. PAUL SECONDARY SCHOOL, NASUTI • P.O.BOX 678, NASUTI IGANGA • "God is My Guide"</p>
          </div>
        </div>
        
        <div className="flex gap-2.5 self-stretch sm:self-auto flex-wrap">
          <button
            onClick={handleOpenAddForm}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs uppercase tracking-wider rounded-lg border border-indigo-500 shadow-sm transition-all duration-150 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Student
          </button>
          <button
            onClick={() => setShowBulkImporter(!showBulkImporter)}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs uppercase tracking-wider rounded-lg shadow-sm transition-all duration-150 cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Bulk Excel Paste
          </button>
          <button
            onClick={() => setShowBulkPhotoMatcher(true)}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500 font-bold text-xs uppercase tracking-wider rounded-lg shadow-sm transition-all duration-150 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" /> Bulk Excel + Photos
          </button>
        </div>
      </header>

      {/* LEVEL WORKFLOW SELECTOR BAR */}
      <div className="no-print bg-slate-900 border-b border-slate-800 shrink-0 px-4 md:px-6 py-2.5 flex flex-col sm:flex-row justify-between items-center gap-3">
        <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 w-full sm:w-auto">
          <button
            onClick={() => setActiveLevel('master')}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeLevel === 'master'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-4 h-4" /> Level 1: Master Database
          </button>
          <button
            onClick={() => setActiveLevel('selective')}
            className={`flex-1 sm:flex-initial px-3 py-2 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeLevel === 'selective'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Printer className="w-4 h-4" /> Level 2: Selective Printing Suite
          </button>
        </div>
        
        <div className="text-[10px] font-mono font-bold uppercase text-slate-400 tracking-wider bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
          {activeLevel === 'master' ? (
            <span className="text-indigo-400">● Database Administration Mode</span>
          ) : (
            <span className="text-amber-400">● Bursar Interactive Print Session</span>
          )}
        </div>
      </div>

      {/* METRICS BENTO GRID */}
      <section className="no-print grid grid-cols-2 md:grid-cols-4 gap-4 p-4 md:p-6 bg-slate-950 border-b border-slate-900 shrink-0 select-none">
        <div className="rounded-xl bg-slate-900 p-4 border border-slate-800/80 hover:border-slate-800 transition-all duration-150 shadow-sm">
          <div className="flex justify-between items-center text-slate-400 text-xs font-bold uppercase tracking-wider font-mono">
            <span>Roster Total</span>
            <Users className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-black mt-2 text-slate-100">{stats.total}</div>
          <p className="text-[10px] text-slate-500 mt-1 font-mono">Term 2 2026 Students Registered</p>
        </div>

        <div className="rounded-xl bg-slate-900 p-4 border border-slate-800/80 hover:border-slate-800 transition-all duration-150 shadow-sm">
          <div className="flex justify-between items-center text-slate-400 text-xs font-bold uppercase tracking-wider font-mono">
            <span>Cleared Students</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black mt-2 text-slate-100 flex items-baseline gap-2">
            <span>{stats.clearedCount}</span>
            <span className="text-xs font-bold text-emerald-400">({stats.clearedPct}%)</span>
          </div>
          <p className="text-[10px] text-slate-500 mt-1 font-mono">Students Cleared &amp; Validated</p>
        </div>

        <div className="rounded-xl bg-slate-900 p-4 border border-slate-800/80 hover:border-slate-800 transition-all duration-150 shadow-sm">
          <div className="flex justify-between items-center text-slate-400 text-xs font-bold uppercase tracking-wider font-mono">
            <span>Clearance Hold</span>
            <AlertCircle className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black mt-2 text-slate-100 flex items-baseline gap-2">
            <span>{stats.balanceCount}</span>
            <span className="text-xs font-bold text-amber-400">({stats.total > 0 ? 100 - stats.clearedPct : 0}%)</span>
          </div>
          <p className="text-[10px] text-slate-500 mt-1 font-mono">Students Awaiting Clearance</p>
        </div>

        <div className="rounded-xl bg-slate-900 p-4 border border-indigo-500/30 bg-indigo-950/20 shadow-indigo-950/10 shadow-inner">
          <div className="flex justify-between items-center text-slate-400 text-xs font-bold uppercase tracking-wider font-mono">
            <span>Print Queue Selected</span>
            <Printer className="w-4 h-4 text-indigo-400 animate-pulse" />
          </div>
          <div className="text-2xl font-black mt-2 text-indigo-300">{stats.selectCount}</div>
          <p className="text-[10px] text-indigo-400 mt-1 font-mono">Total Badges Queued</p>
        </div>
      </section>

      {/* SOLE INTEGRATED DASHBOARD WORKSPACE */}
      <main className="no-print flex-1 flex flex-col lg:flex-row overflow-hidden md:h-0">
        
        {/* LEFT WORKSPACE PANEL: STUDENT TABLE & MANAGEMENT */}
        <section className="flex-1 flex flex-col overflow-y-auto p-4 md:p-6 border-r border-slate-800 gap-4">
          
          {activeLevel === 'master' ? (
            <>
              {/* BULK EXCEL PASTE CONTAINER (COLLAPSIBLE) */}
          {showBulkImporter && (
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
              <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-200">Roster Copy-Paste Importer</h3>
                <span className="text-[10px] text-indigo-400 font-mono">Comma (*,*), Tab, or Pipe (*|*) delimiter</span>
              </div>
              <p className="text-[10px] text-slate-400 leading-relaxed">
                Paste names and grade forms directly from Excel. <span className="text-slate-200 font-semibold font-mono">One student per line</span>. Format optionally: <span className="text-indigo-400 font-mono">Name, Class/Grade, AdminID, Dorm/Day</span>.
              </p>
              <textarea
                value={bulkInput}
                onChange={(e) => setBulkInput(e.target.value)}
                placeholder="Examples:&#10;Kofi Mensah, S.1 A, ADM-101, Boarder&#10;Winfred Banda, S.5 Sciences, ADM-102, Day Scholar"
                className="w-full h-28 bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs font-mono text-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-600"
              />
              {bulkImportError && (
                <div className="flex items-center gap-1.5 text-xs text-rose-400 bg-rose-950/20 p-2.5 rounded-lg border border-rose-900/40">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{bulkImportError}</span>
                </div>
              )}
              <div className="flex gap-2 self-end">
                <button
                  onClick={() => setShowBulkImporter(false)}
                  className="px-3 py-1.5 bg-slate-800 text-slate-400 rounded-md text-xs font-bold uppercase tracking-wider border border-slate-700 hover:bg-slate-700 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleBulkImport}
                  className="px-4 py-1.5 bg-indigo-600 text-white rounded-md text-xs font-bold uppercase tracking-wider border border-indigo-500 hover:bg-indigo-500 transition-colors shadow-sm cursor-pointer"
                >
                  Parse and Save
                </button>
              </div>
            </div>
          )}

          {/* BULK ACTIONS / QUEUING AND QUICK-SELECT WIDGETS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* bursars requested "print a certain number of students" */}
            <div className="bg-slate-950 border border-slate-800/80 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                  <Printer className="w-3.5 h-3.5" /> Bursar's Print Queuer
                </h4>
                <p className="text-[10px] text-slate-400 leading-relaxed mt-1">
                  Queue a sequence of students instantly, then choose an option to download or print high fidelity badges.
                </p>
              </div>

              {queueSuccessMessage && (
                <div className="text-[10px] leading-snug bg-emerald-950/70 border border-emerald-800/80 text-emerald-300 p-2 rounded-lg flex items-center gap-1.5 font-semibold animate-pulse">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{queueSuccessMessage}</span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <div className="flex-1 flex bg-slate-900 border border-slate-800 rounded-lg items-center px-2.5 py-1.5">
                  <label className="text-[10px] text-slate-500 font-bold uppercase mr-2 font-mono">Count:</label>
                  <input
                    type="number"
                    min={1}
                    max={filteredStudents.length}
                    value={queueCountInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSelectFirstN(queueCountInput);
                      }
                    }}
                    onChange={(e) => setQueueCountInput(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full bg-transparent text-slate-100 placeholder:text-slate-700 text-xs font-black border-none focus:outline-none focus:ring-0 pr-1 select-all"
                  />
                </div>
                <button
                  onClick={() => handleSelectFirstN(queueCountInput)}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500 font-bold text-xs uppercase tracking-wider rounded-lg transition-all duration-150 shrink-0 shadow-sm cursor-pointer"
                  title="Select N students in table to queue them for printing"
                >
                  Queue Selected
                </button>
              </div>

              {/* Select All by Stream Selector */}
              <div className="border-t border-slate-900/60 pt-2.5 mt-1 space-y-2">
                <div className="flex justify-between items-center text-[9px] text-slate-500 uppercase font-mono font-bold tracking-wider">
                  <span>Select / Queue All by Stream:</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex bg-slate-900 border border-slate-800 rounded-lg items-center px-2 py-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0 mr-1.5" />
                    <select
                      value={selectedStreamForQueue}
                      onChange={(e) => setSelectedStreamForQueue(e.target.value)}
                      className="bg-transparent text-slate-300 text-[10px] w-full font-bold border-none focus:outline-none focus:ring-0 uppercase tracking-widest cursor-pointer"
                    >
                      {dynamicStreamOptions.map((stream) => (
                        <option className="bg-slate-950 text-slate-200" key={stream} value={stream}>
                          STREAM {stream.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    onClick={() => {
                      const streamStudents = students.filter(s => {
                        const parts = (s.gradeClass || '').trim().split(/\s+/);
                        const stream = parts.slice(1).join(' ') || 'A';
                        return stream.trim().toLowerCase() === selectedStreamForQueue.trim().toLowerCase();
                      });
                      const streamIds = streamStudents.map(s => s.id);
                      if (streamIds.length > 0) {
                        setSelectedIds(prev => {
                          const otherIds = prev.filter(id => !streamIds.includes(id));
                          return [...otherIds, ...streamIds];
                        });
                        setQueueSuccessMessage(`Queued all ${streamStudents.length} students in Stream ${selectedStreamForQueue.toUpperCase()}!`);
                        setTimeout(() => setQueueSuccessMessage(null), 4000);
                      } else {
                        setQueueSuccessMessage(`No students found for Stream ${selectedStreamForQueue.toUpperCase()}`);
                        setTimeout(() => setQueueSuccessMessage(null), 4000);
                      }
                    }}
                    className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500 font-bold text-xs uppercase tracking-wider rounded-lg transition-all duration-150 shrink-0 shadow-sm cursor-pointer"
                    title="Queue all students of this stream"
                  >
                    Select Stream
                  </button>
                </div>
              </div>

              {selectedIds.length > 0 ? (
                <div className="border-t border-slate-900 pt-2.5 mt-1 space-y-2">
                  <div className="flex justify-between items-center text-[9px] text-slate-500 uppercase font-mono font-bold tracking-wider">
                    <span>Print Queue Action:</span>
                    <span className="text-indigo-400 font-extrabold">{selectedIds.length} Student Cards Selected</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={handleTriggerPdfExport}
                      disabled={isGeneratingPdf}
                      className="flex items-center justify-center gap-1 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-[10px] uppercase tracking-wider rounded-lg border border-indigo-500 transition-all duration-150 shadow-sm cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </button>
                    <button
                      onClick={handleTriggerWebPrint}
                      className="flex items-center justify-center gap-1 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-extrabold text-[10px] uppercase tracking-wider rounded-lg border border-slate-700 transition-all duration-150 shadow-sm cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print Layout
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-[9.5px] text-slate-500 italic flex items-center gap-1">
                  <Info className="w-3 h-3 text-slate-600 shrink-0" />
                  <span>Enter student count, click 'Queue Selected', then press 'Download PDF' or 'Print Layout'!</span>
                </div>
              )}
            </div>

            {/* BATCH STATUS MODIFIER CODES */}
            <div className="bg-slate-950 border border-slate-800/80 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                  <ArrowRightLeft className="w-3.5 h-3.5" /> Bulk Status Action
                </h4>
                <p className="text-[10px] text-slate-400 leading-relaxed mt-1">
                  Apply security clearance eligibility status shifts to all checked students.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleBulkUpdate(true)}
                  disabled={selectedIds.length === 0}
                  className="w-full bg-emerald-950 hover:bg-emerald-900 border border-emerald-800/50 py-1.8 text-[9px] font-black tracking-wider text-emerald-300 uppercase rounded-lg transition-all disabled:opacity-30 cursor-pointer"
                >
                  ✔ Clear Checked
                </button>
                <button
                  onClick={() => handleBulkUpdate(false)}
                  disabled={selectedIds.length === 0}
                  className="w-full bg-rose-950 hover:bg-rose-900 border border-rose-800/50 py-1.8 text-[9px] font-black tracking-wider text-rose-300 uppercase rounded-lg transition-all disabled:opacity-30 cursor-pointer"
                >
                  ✖ Place Hold
                </button>
              </div>
            </div>

          </div>

          {/* ACTIVE REGISTRY CONTROL: ADVANCED FILTERS */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex flex-col md:flex-row gap-3">
              {/* Search Bar */}
              <div className="flex-1 flex bg-slate-900 border border-slate-850 rounded-lg items-center px-3 py-1.5">
                <Search className="w-4 h-4 text-slate-500 shrink-0 mr-2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search students by Name, ADM ID, or Form Class..."
                  className="w-full bg-transparent text-slate-100 placeholder:text-slate-600 text-xs border-none focus:outline-none focus:ring-0"
                />
              </div>

              {/* Class Filter */}
              <div className="flex bg-slate-900 border border-slate-850 rounded-lg items-center px-2 py-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0 mr-1.5" />
                <select
                  value={filterClass}
                  onChange={(e) => setFilterClass(e.target.value)}
                  className="bg-transparent text-slate-300 text-[10px] font-bold border-none focus:outline-none focus:ring-0 uppercase tracking-widest"
                >
                  <option value="All">FORM / GRADE: ALL</option>
                  {uniqueClassesList.filter(c => c !== 'All').map((c) => (
                    <option key={c} value={c}>{c.toUpperCase()}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Micro Filter Chips row */}
            <div className="flex flex-wrap gap-2 items-center text-xs">
              <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider font-mono">Filters:</span>
              
              <select
                value={filterClearance}
                onChange={(e) => setFilterClearance(e.target.value)}
                className="bg-slate-900 border border-slate-850 py-1 px-2 text-[10px] text-slate-400 font-medium rounded-md focus:outline-none uppercase"
              >
                <option value="All">CLEARANCE: ALL</option>
                <option value="Cleared">CLEARED ONLY</option>
                <option value="Hold">ON HOLD</option>
              </select>

              <select
                value={filterBoarding}
                onChange={(e) => setFilterBoarding(e.target.value)}
                className="bg-slate-900 border border-slate-850 py-1 px-2 text-[10px] text-slate-400 font-medium rounded-md focus:outline-none uppercase"
              >
                <option value="All">BOARDING: ALL</option>
                <option value="Boarder">BOARDER</option>
                <option value="Day Scholar">DAY SCHOLAR</option>
              </select>

              <button
                onClick={handleResetFilters}
                className="text-[10px] text-indigo-400 font-bold hover:text-indigo-300 ml-auto px-2 py-1 rounded hover:bg-slate-900 uppercase font-mono tracking-wider cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {/* TABLE CONTAINER */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-md flex-1 min-h-[300px] flex flex-col justify-between">
            {/* CONTAINER HEADER SWITCHER */}
            <div className="bg-slate-900/40 p-3 border-b border-slate-850 flex items-center justify-between flex-wrap gap-2.5">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-indigo-550 animate-pulse" />
                <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">
                  Active Student Registry Database
                </h3>
              </div>
              
              <div className="bg-slate-950 p-1 rounded-lg border border-slate-800 flex gap-1 text-[9px] font-bold font-mono tracking-wider leading-none select-none uppercase">
                <button
                  onClick={() => setViewMode('board')}
                  className={`px-2.5 py-1.5 rounded-md cursor-pointer transition-all flex items-center gap-1.5 ${
                    viewMode === 'board' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" /> Grouped Board
                </button>
                <button
                  onClick={() => setViewMode('list')}
                  className={`px-2.5 py-1.5 rounded-md cursor-pointer transition-all flex items-center gap-1.5 ${
                    viewMode === 'list' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" /> Registry List
                </button>
              </div>
            </div>

            {/* GROUPED BOARD VIEW (Board Mode) */}
            {viewMode === 'board' ? (
              <div className="flex-1 flex flex-col min-h-[400px] bg-slate-950/40 select-none">
                {/* CLASS SELECTOR TABS FOR BOARD VIEW */}
                <div className="bg-slate-900 border-b border-slate-850 p-2.5 flex items-center justify-between overflow-x-auto select-none gap-3">
                  <div className="flex items-center gap-2 pl-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                    <span className="text-[10px] font-black font-mono uppercase text-slate-400 tracking-widest shrink-0">
                      Active Class View:
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    {['S.1', 'S.2', 'S.3', 'S.4', 'S.5', 'S.6'].map((className) => {
                      const isActive = activeBoardClass === className;
                      
                      let badgeColor = '';
                      if (className === 'S.1') badgeColor = isActive ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400 ring-2 ring-emerald-500/10 font-extrabold shadow-sm' : 'border-slate-800 text-slate-400 hover:bg-slate-900 hover:border-emerald-500/30 hover:text-emerald-400';
                      if (className === 'S.2') badgeColor = isActive ? 'bg-sky-500/15 border-sky-500/50 text-sky-400 ring-2 ring-sky-500/10 font-extrabold shadow-sm' : 'border-slate-800 text-slate-400 hover:bg-slate-900 hover:border-sky-500/30 hover:text-sky-400';
                      if (className === 'S.3') badgeColor = isActive ? 'bg-blue-500/15 border-blue-500/50 text-blue-400 ring-2 ring-blue-500/10 font-extrabold shadow-sm' : 'border-slate-800 text-slate-400 hover:bg-slate-900 hover:border-blue-500/30 hover:text-blue-400';
                      if (className === 'S.4') badgeColor = isActive ? 'bg-amber-500/15 border-amber-500/50 text-amber-400 ring-2 ring-amber-500/10 font-extrabold shadow-sm' : 'border-slate-800 text-slate-400 hover:bg-slate-900 hover:border-amber-500/30 hover:text-amber-400';
                      if (className === 'S.5' || className === 'S.6') badgeColor = isActive ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-400 ring-2 ring-indigo-500/10 font-extrabold shadow-sm' : 'border-slate-800 text-slate-400 hover:bg-slate-900 hover:border-indigo-500/30 hover:text-indigo-400';

                      return (
                        <button
                          key={className}
                          onClick={() => setActiveBoardClass(className)}
                          className={`px-3 py-1 text-xs font-bold tracking-wider uppercase font-mono border rounded-lg transition-all cursor-pointer ${badgeColor}`}
                        >
                          {className}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(() => {
                  const parseClassAndStream = (gradeClassStr: string) => {
                    const parts = (gradeClassStr || '').trim().split(/\s+/);
                    const className = parts[0] || 'Unknown';
                    const streamName = parts.slice(1).join(' ') || 'A';
                    return { className, streamName };
                  };

                  const getStreamsForClass = (className: string) => {
                    const defaults = ['S.5', 'S.6'].includes(className)
                      ? ['Arts', 'Sciences']
                      : ['A', 'B', 'C'];
                    
                    const registeredInClass = students.filter(s => {
                      const parts = (s.gradeClass || '').trim().split(/\s+/);
                      return parts[0] === className;
                    });
                    const customStreams = Array.from(new Set<string>(registeredInClass.map(s => {
                      const parts = (s.gradeClass || '').trim().split(/\s+/);
                      return parts.slice(1).join(' ') || 'A';
                    }))).filter(sn => sn && !defaults.includes(sn));
                    
                    return [...defaults, ...customStreams];
                  };

                  const streams = getStreamsForClass(activeBoardClass);

                  // Extract students that belong to this class specifically
                  const boardStudents = students.filter(s => {
                    const parsed = parseClassAndStream(s.gradeClass);
                    if (parsed.className !== activeBoardClass) return false;
                    
                    // Also respect parent advanced searches and clearance filters
                    const matchesQuery = !searchQuery ? true : (
                      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      s.adminNo.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      s.gradeClass.toLowerCase().includes(searchQuery.toLowerCase())
                    );
                    const matchesClearance =
                      filterClearance === 'All' ||
                      (filterClearance === 'Cleared' && s.isCleared) ||
                      (filterClearance === 'Hold' && !s.isCleared);
                    const matchesBoarding = filterBoarding === 'All' || s.boardingStatus === filterBoarding;
                    
                    return matchesQuery && matchesClearance && matchesBoarding;
                  });

                  // Group boardStudents by stream
                  const studentsByStream: Record<string, Student[]> = {};
                  streams.forEach(stream => {
                    studentsByStream[stream] = boardStudents.filter(s => {
                      const parsed = parseClassAndStream(s.gradeClass);
                      return parsed.streamName === stream;
                    });
                  });

                  // Find max rows across streams
                  const maxRows = Math.max(...streams.map(stream => studentsByStream[stream]?.length || 0), 5);

                  if (boardStudents.length === 0) {
                    return (
                      <div className="w-full flex-1 flex flex-col items-center justify-center p-12 text-slate-500 font-medium">
                        <AlertCircle className="w-8 h-8 text-slate-600 mb-2" />
                        <span>No records found in Class {activeBoardClass} matching active search criteria.</span>
                      </div>
                    );
                  }

                  return (
                    <div className="flex-1 overflow-auto max-h-[500px] scrollbar-thin scrollbar-thumb-slate-800">
                      <table className="w-full text-left border-collapse select-none border border-slate-850 bg-slate-950/30 table-fixed">
                        <thead>
                          <tr className="border-b border-slate-800 bg-slate-900/60 font-mono text-[9px] font-black tracking-widest uppercase">
                            {/* Top-Left Blank Google Sheets cell */}
                            <th className="py-2.5 px-3 w-12 border-r border-slate-850 text-slate-500 text-center bg-slate-900/80">
                              REF
                            </th>
                            {streams.map((stream) => {
                              const streamStudents = studentsByStream[stream] || [];
                              const activeStreamIds = streamStudents.map(s => s.id);
                              const allSelected = activeStreamIds.length > 0 && activeStreamIds.every(id => selectedIds.includes(id));
                              return (
                                <th 
                                  key={stream} 
                                  className="py-2 px-3 border-r border-slate-850 text-slate-350 font-bold font-mono tracking-widest text-[11px] relative bg-slate-900/80 align-middle"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex items-center shrink-0">
                                      <input
                                        type="checkbox"
                                        checked={allSelected}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            setSelectedIds(prev => {
                                              const distinct = new Set([...prev, ...activeStreamIds]);
                                              return Array.from(distinct);
                                            });
                                          } else {
                                            setSelectedIds(prev => prev.filter(id => !activeStreamIds.includes(id)));
                                          }
                                        }}
                                        className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-800 text-indigo-500 focus:ring-0 focus:ring-offset-0 cursor-pointer"
                                        title="Select/Deselect all in this stream column"
                                      />
                                    </div>
                                    <span className="flex-1 text-center truncate">
                                      {stream.toUpperCase() === 'ARTS' || stream.toUpperCase() === 'SCIENCES' 
                                        ? `${stream.toUpperCase()} STREAM` 
                                        : `STREAM ${stream.toUpperCase()}`}
                                    </span>
                                  </div>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-850 text-xs text-slate-300">
                          {Array.from({ length: maxRows }).map((_, rowIndex) => (
                            <tr key={rowIndex} className="border-b border-slate-855 hover:bg-slate-900/10">
                              {/* Left Side Google Sheets row numbering */}
                              <td className="py-2 text-center text-[10px] font-black font-mono text-slate-500 bg-slate-900/40 select-none border-r border-slate-850">
                                {rowIndex + 1}
                              </td>

                              {streams.map((stream) => {
                                const list = studentsByStream[stream] || [];
                                const s = list[rowIndex];

                                if (s) {
                                  const isChecked = selectedIds.includes(s.id);
                                  const isFocused = previewStudentId === s.id;
                                  const numIndex = rowIndex + 1;

                                  return (
                                    <td 
                                      key={stream + '-' + s.id}
                                      onClick={() => setPreviewStudentId(s.id)}
                                      className={`p-2 border-r border-slate-850 relative cursor-pointer select-none transition-all duration-100 ${
                                        isFocused 
                                          ? 'bg-indigo-950/40 shadow-inner' 
                                          : 'hover:bg-slate-900/50'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        {/* Action Stack */}
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={() => {
                                              setSelectedIds((prev) =>
                                                prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                                              );
                                            }}
                                            className="w-3.5 h-3.5 rounded border-slate-750 bg-slate-850 text-indigo-600 focus:ring-0 focus:ring-offset-0 cursor-pointer"
                                          />
                                          <span 
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              toggleRowStatus(s.id);
                                            }}
                                            className={`w-2 h-2 rounded-full cursor-pointer shrink-0 border border-slate-900 ${
                                              s.isCleared ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.5)]' : 'bg-rose-500 shadow-[0_0_6px_rgba(239,68,68,0.5)]'
                                            }`}
                                            title="Click to toggle status"
                                          />
                                          {/* Mini Number Badge */}
                                          <span className="text-[9px] font-black font-mono text-slate-500 bg-slate-900 border border-slate-800 w-4.5 h-4.5 flex items-center justify-center rounded">
                                            {numIndex}
                                          </span>
                                        </div>

                                        {/* Student Details with Photo */}
                                        <div className="flex items-center gap-2 flex-1 min-w-0">
                                          <div className="w-[30px] h-[40px] bg-slate-900 rounded border border-slate-800 shrink-0 overflow-hidden flex items-center justify-center shadow-3xs">
                                            {s.photo ? (
                                              <img 
                                                src={s.photo} 
                                                alt={s.name} 
                                                className="w-full h-full object-cover"
                                                referrerPolicy="no-referrer"
                                              />
                                            ) : (
                                              <svg className="w-5 h-5 text-slate-600" fill="currentColor" viewBox="0 0 20 20">
                                                <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                                              </svg>
                                            )}
                                          </div>
                                          <div className="min-w-0">
                                            <h4 className={`text-[10px] font-extrabold leading-tight truncate ${isFocused ? 'text-indigo-300' : 'text-slate-100'}`}>
                                              {s.name}
                                            </h4>
                                            <span className="text-[8px] font-mono text-slate-500 block leading-none select-all mt-0.5">
                                              {s.adminNo}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Status Tag & actions hover overlay */}
                                        <div className="flex items-center gap-1 shrink-0">
                                          <span className={`text-[7.5px] font-black font-mono px-1 py-0.5 rounded leading-none ${
                                            s.isCleared ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-900/40' : 'bg-rose-950/60 text-rose-400 border border-rose-900/40'
                                          }`}>
                                            {s.isCleared ? 'OK' : 'HOLD'}
                                          </span>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenEditForm(s);
                                            }}
                                            className="text-slate-500 hover:text-emerald-400 p-0.5 transition-colors cursor-pointer"
                                            title="Edit student"
                                          >
                                            <Edit2 className="w-3 h-3" />
                                          </button>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleDeleteStudent(s.id);
                                            }}
                                            className="text-slate-500 hover:text-rose-455 p-0.5 transition-colors cursor-pointer"
                                            title="Remove student"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>
                                    </td>
                                  );
                                } else {
                                  return (
                                    <td 
                                      key={`empty-${stream}-${rowIndex}`}
                                      className="p-2 border-r border-slate-850 bg-slate-950/10 text-center"
                                    >
                                      <span className="text-[10px] text-slate-750 font-mono select-none">-</span>
                                    </td>
                                  );
                                }
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse select-none">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[9px] font-mono font-bold text-slate-400 uppercase tracking-widest">
                    <th className="py-3 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={filteredStudents.length > 0 && selectedIds.length === filteredStudents.length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIds(filteredStudents.map((s) => s.id));
                          } else {
                            setSelectedIds([]);
                          }
                        }}
                        className="rounded border-slate-700 bg-slate-800 text-indigo-600 focus:ring-0 focus:ring-offset-0"
                      />
                    </th>
                    <th className="py-3 px-3">Student Details</th>
                    <th className="py-3 px-3">Admin No</th>
                    <th className="py-3 px-3">Class &amp; Stream</th>
                    <th className="py-3 px-3 text-center">Clearance Status</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850 text-xs">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500 font-medium">
                        No student records found matching active metrics.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((s) => {
                      const isChecked = selectedIds.includes(s.id);
                      return (
                        <tr
                          key={s.id}
                          className={`hover:bg-slate-900/40 transition-colors duration-100 ${
                            isChecked ? 'bg-indigo-950/20' : ''
                          }`}
                        >
                          {/* Checkbox */}
                          <td className="py-3 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                setSelectedIds((prev) =>
                                  prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                                );
                              }}
                              className="rounded border-slate-700 bg-slate-800 text-indigo-600 focus:ring-0 focus:ring-offset-0 cursor-pointer"
                            />
                          </td>

                          {/* Student Info */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-3">
                              {/* Selection Highlight Pointer */}
                              <button
                                onClick={() => setPreviewStudentId(s.id)}
                                className={`w-2.5 h-2.5 rounded-full transition-colors shrink-0 cursor-pointer ${
                                  previewStudentId === s.id ? 'bg-indigo-500 animate-pulse' : 'bg-slate-700 hover:bg-slate-500'
                                }`}
                                title="Set Focus preview card"
                              />

                              {/* Mini Passport Photo Thumbnail */}
                              <div className="w-8 h-9 rounded bg-slate-950 border border-slate-800/85 flex items-center justify-center overflow-hidden shrink-0 shadow-sm relative">
                                {s.photo ? (
                                  <img src={s.photo} alt={s.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                                ) : (
                                  <svg className="w-4 h-4 text-slate-600" fill="currentColor" viewBox="0 0 20 20">
                                    <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                                  </svg>
                                )}
                              </div>

                              <div>
                                <span
                                  onClick={() => setPreviewStudentId(s.id)}
                                  className="font-bold text-slate-100 hover:text-indigo-400 cursor-pointer transition-colors"
                                >
                                  {s.name}
                                </span>
                                <div className="text-[10px] text-indigo-400 font-semibold mt-0.5">
                                  {s.boardingStatus === 'Boarder' ? 'Hosteler' : 'Day Scholar'}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Admin No */}
                          <td className="py-3 px-3 font-mono font-bold text-slate-400">{s.adminNo}</td>

                          {/* Class & Stream */}
                          <td className="py-3 px-3 font-semibold text-slate-350">
                            {(() => {
                              const clsParts = (s.gradeClass || '').split(' ');
                              return (
                                <div className="flex flex-col">
                                  <span className="text-slate-200 font-bold">{clsParts[0]}</span>
                                  <span className="text-[9.5px] text-slate-500 font-bold uppercase tracking-wider">
                                    Stream {clsParts.slice(1).join(' ') || 'A'}
                                  </span>
                                </div>
                              );
                            })()}
                          </td>
                                                   {/* Clearance Status */}
                          <td className="py-3 px-3 text-center">
                            <button
                              onClick={() => toggleRowStatus(s.id)}
                              className={`inline-flex px-3 py-1 rounded-full font-mono font-black text-[9px] tracking-wider uppercase border text-center cursor-pointer transition-colors duration-200 ${
                                s.isCleared
                                  ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-400 hover:bg-emerald-900/30'
                                  : 'bg-rose-950/40 border-rose-800/60 text-rose-400 hover:bg-rose-900/30'
                              }`}
                              title="Click to toggle clearance status"
                            >
                              {s.isCleared ? 'CLEARED' : 'HOLD'}
                            </button>
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex gap-1.5 align-middle">
                              <button
                                onClick={() => setScanModeStudent(s)}
                                className="p-1 text-slate-400 hover:bg-slate-800 rounded-md hover:text-indigo-400 cursor-pointer transition-all duration-150"
                                title="Mobile scanning pass"
                              >
                                <QrCode className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleOpenEditForm(s)}
                                className="p-1 text-slate-400 hover:bg-slate-800 rounded-md hover:text-emerald-400 cursor-pointer transition-all duration-150"
                                title="Edit registration"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteStudent(s.id)}
                                className="p-1 text-slate-400 hover:bg-slate-800 rounded-md hover:text-rose-400 cursor-pointer transition-all duration-150"
                                title="Remove Student"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}

            {/* Table Footer Actions */}
            <div className="p-4 border-t border-slate-850 bg-slate-900/40 flex flex-col md:flex-row gap-3 justify-between items-center text-xs">
              <span className="text-slate-500 font-mono">
                Showing {filteredStudents.length} of {students.length} Total Registered Students
              </span>
              
              {selectedIds.length > 0 && (
                <div className="flex gap-2.5 items-center">
                  <span className="text-amber-400 font-bold font-mono text-[10px] uppercase bg-amber-950/30 border border-amber-900/40 px-2.5 py-1 rounded-md">
                    Queue: {selectedIds.length} Selected
                  </span>
                  <button
                    onClick={handleDeleteSelected}
                    className="px-3 py-1.5 bg-rose-950/40 text-rose-400 border border-rose-900/40 rounded-lg hover:bg-rose-900/30 hover:text-rose-300 transition-colors uppercase font-mono font-bold text-[10px] tracking-wider cursor-pointer"
                  >
                    Delete Selected
                  </button>
                  <button
                    onClick={() => setSelectedIds([])}
                    className="px-3 py-1.5 bg-slate-800 text-slate-400 border border-slate-700 rounded-lg hover:text-slate-200 transition-colors uppercase font-mono font-bold text-[10px] tracking-wider cursor-pointer"
                  >
                    Deselect All
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <Printer className="w-5 h-5 text-indigo-400" />
              <div>
                <h3 className="text-sm font-black uppercase text-slate-100 tracking-wider">Bursar's Selective Card Printing Suite</h3>
                <p className="text-[10px] text-slate-400 mt-0.5 uppercase tracking-wide font-mono">Temporary session-based printing workspace</p>
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-3 leading-relaxed">
              Generate IDs and attendance clearance logs for a custom selection of students. Paste admission codes or names from an Excel sheet, or upload a roster list. The system matches students from the Master Database automatically, without affecting any permanent database states.
            </p>
          </div>

          {/* TWO COLUMN SELECTIVE ROSTER INPUT */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Textarea Paste Roster Box */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                <ClipboardList className="w-4 h-4 text-indigo-400" /> Paste Student List / IDs
              </h4>
              <p className="text-[10px] text-slate-400 leading-normal font-medium">
                Copy a list of registration codes or student names from Excel (one student per line) and paste them below:
              </p>
              <textarea
                value={selectiveInputText}
                onChange={(e) => setSelectiveInputText(e.target.value)}
                placeholder="Examples (one per line):&#10;ADM-2026-001&#10;Tendai Mutasa&#10;Arthur Pendelton&#10;S.1 Stream A names"
                className="w-full h-32 bg-slate-950 border border-slate-850 rounded-lg p-3 text-xs font-mono text-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 placeholder:text-slate-700"
              />
            </div>

            {/* Drag and Drop File Upload Box */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                  <Upload className="w-4 h-4 text-emerald-400" /> Upload Spreadsheet / CSV
                </h4>
                <p className="text-[10px] text-slate-400 leading-normal mt-2 font-medium">
                  Upload a comma-separated roster (CSV) or a plain text file containing your target list of students to cross-reference:
                </p>
              </div>

              <div className="border-2 border-dashed border-slate-800 hover:border-indigo-500/50 bg-slate-950/60 p-4 rounded-xl text-center cursor-pointer transition-all relative">
                <input
                  type="file"
                  accept=".csv, .txt"
                  onChange={handleSelectiveFileUpload}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
                <Upload className="w-6 h-6 text-slate-500 mx-auto mb-2" />
                <span className="block text-[10px] uppercase font-black text-slate-300 tracking-wider">Drag &amp; Drop List File</span>
                <span className="block text-[8.5px] text-slate-500 font-mono mt-1">Accepts UTF-8 CSV or Plain Text (.txt) up to 2MB</span>
              </div>

              {selectiveFileError && (
                <div className="text-[10px] text-rose-450 font-bold bg-rose-955/20 border border-rose-900/40 p-2 rounded-md font-mono">
                  Error: {selectiveFileError}
                </div>
              )}

              <div className="flex gap-2 justify-end">
                {selectiveMatchedIds.length > 0 && (
                  <button
                    onClick={handleResetSelectiveSession}
                    className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-755 hover:text-white border border-slate-700 text-slate-400 rounded-lg font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    Reset Session
                  </button>
                )}
                <button
                  onClick={() => handleRunAutoMatch(selectiveInputText)}
                  disabled={!selectiveInputText.trim()}
                  className="px-5 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-lg font-black text-[10px] uppercase tracking-wider border border-indigo-500 shadow-sm transition-all duration-100 cursor-pointer"
                >
                  🔍 Run Auto-Match Process
                </button>
              </div>
            </div>
          </div>

          {/* DYNAMIC MATCH REPORT STATUS BAR */}
          {selectiveParsedRowsCount > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-950 border border-slate-850 p-3 rounded-xl">
              <div className="bg-slate-900/60 p-2 border border-slate-850/60 rounded-lg text-center">
                <span className="block text-[8px] font-mono text-slate-500 uppercase font-black">Lines Analyzed</span>
                <span className="text-base font-black text-slate-300 mt-0.5 block">{selectiveParsedRowsCount}</span>
              </div>
              <div className="bg-slate-900/60 p-2 border border-slate-850/60 rounded-lg text-center">
                <span className="block text-[8px] font-mono text-emerald-400 uppercase font-black">Matched Students</span>
                <span className="text-base font-black text-emerald-400 mt-0.5 block">{selectiveMatchedIds.length}</span>
              </div>
              <div className="bg-slate-900/60 p-2 border border-slate-850/60 rounded-lg text-center">
                <span className="block text-[8px] font-mono text-amber-400 uppercase font-black">Queued for Print</span>
                <span className="text-base font-black text-amber-400 mt-0.5 block">{selectiveSelectedIds.length}</span>
              </div>
              <div className="bg-slate-900/60 p-2 border border-slate-850/60 rounded-lg text-center">
                <span className="block text-[8px] font-mono text-rose-455 uppercase font-black">Unmatched Names</span>
                <span className="text-base font-black text-rose-455 mt-0.5 block">{selectiveUnmatchedRows.length}</span>
              </div>
            </div>
          )}

          {/* UNMATCHED ENTRIES ALERTS */}
          {selectiveUnmatchedRows.length > 0 && (
            <div className="bg-rose-955/10 border border-rose-900/40 rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-rose-400 font-extrabold uppercase font-mono text-[10px] tracking-wider">
                <AlertCircle className="w-4 h-4" />
                <span>Cross-Reference Warnings: {selectiveUnmatchedRows.length} Unmatched Lines Found</span>
              </div>
              <p className="text-[10px] text-slate-400 leading-relaxed font-medum">
                The following entries from your Excel or list upload could not be paired with any active student record in the Master Register. Please verify spelling, typos, or exact registration keycards:
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 bg-slate-950/80 rounded-lg border border-slate-850">
                {selectiveUnmatchedRows.map((row, rIdx) => (
                  <span key={`unmatched-${rIdx}`} className="px-2 py-0.5 bg-rose-955/35 border border-rose-900/30 text-rose-450 rounded text-[9px] font-mono leading-none font-bold">
                    {row}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* MATCHED PREVIEW ROSTER & ACTIONS */}
          {selectiveMatchedIds.length > 0 && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-sm">
              {/* Header list controls */}
              <div className="p-4 bg-slate-950 border-b border-slate-850 flex flex-col sm:flex-row justify-between items-center gap-3">
                <div>
                  <h4 className="text-xs font-black uppercase text-indigo-400 tracking-wider">Matched Session Preview Roster</h4>
                  <p className="text-[9px] text-slate-500 font-mono mt-0.5 uppercase tracking-wide">Select individual boxes below to queue for layout compilation</p>
                </div>

                <div className="flex gap-2 w-full sm:w-auto items-center">
                  <div className="relative flex-1 sm:w-48">
                    <input
                      type="text"
                      value={selectiveSearchQuery}
                      onChange={(e) => setSelectiveSearchQuery(e.target.value)}
                      placeholder="Search matched session..."
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg py-1.5 pl-7 pr-3 text-xs text-slate-350 placeholder:text-slate-600 focus:outline-none"
                    />
                    <Search className="w-3.5 h-3.5 text-slate-600 absolute left-2.5 top-2" />
                  </div>

                  <button
                    onClick={() => {
                      if (selectiveSelectedIds.length === selectiveMatchedIds.length) {
                        setSelectiveSelectedIds([]);
                      } else {
                        setSelectiveSelectedIds([...selectiveMatchedIds]);
                      }
                    }}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-755 border border-slate-700 rounded-lg text-[9px] font-black uppercase font-mono text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    {selectiveSelectedIds.length === selectiveMatchedIds.length ? 'Deselect All' : 'Select All Match'}
                  </button>
                </div>
              </div>

              {/* list table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse select-none">
                  <thead>
                    <tr className="border-b border-slate-850 bg-slate-950/20 text-[9px] font-mono font-bold text-slate-500 uppercase tracking-widest">
                      <th className="py-2.5 px-3 w-10 text-center">Checked</th>
                      <th className="py-2.5 px-3">Student Details</th>
                      <th className="py-2.5 px-3">Admin No</th>
                      <th className="py-2.5 px-3">Class stream</th>
                      <th className="py-2.5 px-3 text-center">Clearance Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-850 text-xs text-slate-300">
                    {filteredSelectiveStudents.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-slate-500 font-mono text-[10px]">
                          No matched records match the active search word.
                        </td>
                      </tr>
                    ) : (
                      filteredSelectiveStudents.map((s) => {
                        const isChecked = selectiveSelectedIds.includes(s.id);
                        return (
                          <tr
                            key={`selective-tr-${s.id}`}
                            className={`hover:bg-slate-900/30 transition-colors duration-100 ${
                              isChecked ? 'bg-indigo-950/25' : ''
                            }`}
                          >
                            {/* Print Queue Checkbox */}
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  setSelectiveSelectedIds((prev) =>
                                    prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                                  );
                                }}
                                className="rounded border-slate-800 bg-slate-950 text-indigo-600 focus:ring-0 focus:ring-offset-0 cursor-pointer"
                              />
                            </td>

                            {/* Student Details */}
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2.5">
                                <button
                                  onClick={() => setPreviewStudentId(s.id)}
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                    previewStudentId === s.id ? 'bg-indigo-500 animate-pulse' : 'bg-slate-800 hover:bg-slate-600'
                                  }`}
                                  title="Focus card preview"
                                />
                                {/* Small avatar thumbnail */}
                                <div className="w-7 h-9 rounded bg-slate-950 border border-slate-850 overflow-hidden shrink-0">
                                  {s.photo ? (
                                    <img src={s.photo} alt={s.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                                  ) : (
                                    <svg className="w-3.5 h-3.5 text-slate-700 mx-auto mt-1" fill="currentColor" viewBox="0 0 20 20">
                                      <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                                    </svg>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <span
                                    onClick={() => setPreviewStudentId(s.id)}
                                    className="font-bold text-slate-200 hover:text-indigo-400 cursor-pointer transition-colors block text-xs"
                                  >
                                    {s.name}
                                  </span>
                                  <span className="text-[9px] text-slate-500 font-bold block">{s.boardingStatus === 'Boarder' ? 'Hosteler' : 'Day Scholar'}</span>
                                </div>
                              </div>
                            </td>

                            {/* Registration Code */}
                            <td className="py-2.5 px-3 font-mono font-bold text-[10.5px] text-slate-400">{s.adminNo}</td>

                            {/* Class Stream */}
                            <td className="py-2.5 px-3 font-bold text-slate-350">{s.gradeClass}</td>

                            {/* Clearance status badge */}
                            <td className="py-2.5 px-3 text-center">
                              <span className={`px-2.5 py-0.5 rounded-full font-mono text-[8.5px] font-black tracking-wider uppercase border border-solid ${
                                s.isCleared
                                  ? 'bg-emerald-950/30 border-emerald-855 text-emerald-400'
                                  : 'bg-rose-950/30 border-rose-855 text-rose-400'
                              }`}>
                                {s.isCleared ? 'CLEARED' : 'HOLD'}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Summary row footer */}
              <div className="p-3 bg-slate-950 border-t border-slate-850 text-[10px] flex justify-between items-center text-slate-500 font-mono">
                <span>
                  Cross-referenced {selectiveMatchedIds.length} of {students.length} Master Students
                </span>
                <span className="font-bold text-indigo-400">
                  Queue state: {selectiveSelectedIds.length} Matched Cards Selected
                </span>
              </div>
            </div>
          )}
        </div>
      )}

    </section>

        {/* RIGHT PREVIEW PANEL: BADGE CARD STUDIO & EXPORTERS */}
        <section className="w-full lg:w-[400px] bg-slate-950 p-4 md:p-6 flex flex-col justify-start gap-4 shrink-0 overflow-y-auto border-t lg:border-t-0 border-slate-900 select-none">
          
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-extrabold text-slate-150 uppercase tracking-tight flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-indigo-400" /> Print Preview Workspace
            </h3>
            <p className="text-[10px] text-slate-500 mt-1">
              Select student on the grid to update live preview parameters. Flip card using toggle controls.
            </p>

            {activePreviewStudent ? (
              <div className="mt-4 flex flex-col items-center gap-4">
                {/* Active Card Frame */}
                <div className="p-1 px-2 bg-slate-100/5 border border-slate-700 rounded-full flex gap-1 text-[9px] font-bold font-mono text-slate-400 uppercase tracking-widest leading-none flex-wrap justify-center">
                  <button
                    onClick={() => setPreviewCardSide('both')}
                    className={`px-3 py-1 rounded-full cursor-pointer transition-all ${
                      previewCardSide === 'both' ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-800'
                    }`}
                  >
                    All Sides
                  </button>
                  <button
                    onClick={() => setPreviewCardSide('front')}
                    className={`px-3 py-1 rounded-full cursor-pointer transition-all ${
                      previewCardSide === 'front' ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-800'
                    }`}
                  >
                    Front
                  </button>
                  <button
                    onClick={() => setPreviewCardSide('back')}
                    className={`px-3 py-1 rounded-full cursor-pointer transition-all ${
                      previewCardSide === 'back' ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-800'
                    }`}
                  >
                    Meal Calendar
                  </button>
                  <button
                    onClick={() => setPreviewCardSide('payment')}
                    className={`px-3 py-1 rounded-full cursor-pointer transition-all ${
                      previewCardSide === 'payment' ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-800'
                    }`}
                  >
                    Payment Mode
                  </button>
                </div>

                <div className="scale-[0.9] origin-top md:scale-[0.95] flex flex-col gap-4">
                  <ClearanceCard
                    student={activePreviewStudent}
                    side={previewCardSide}
                    interactive={false}
                    logoBase64={schoolLogo}
                  />
                </div>
                
                {/* Micro info */}
                <div className="w-full bg-slate-950 rounded-lg p-2.5 border border-slate-850 text-[10px] text-left">
                  <div className="flex justify-between font-mono font-bold text-slate-400 border-b border-slate-850 pb-1 mb-1">
                    <span>Admin Code</span>
                    <span className="text-slate-200">{activePreviewStudent.adminNo}</span>
                  </div>
                  {activePreviewStudent.remarks && (
                    <p className="text-slate-500 italic mt-0.5 leading-relaxed font-sans">
                      "{activePreviewStudent.remarks}"
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="py-20 text-center text-xs text-slate-500 font-medium">
                Please register a student to load active layouts.
              </div>
            )}
          </div>

          {/* SCHOOL LOGO & CREST SETTINGS CARD */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Award className="w-4 h-4 text-amber-500" /> School Branding Logo
              </span>
              {schoolLogo && (
                <button
                  type="button"
                  onClick={handleResetLogo}
                  className="text-[9px] hover:text-rose-450 text-slate-400 font-extrabold uppercase transition-colors pointer-events-auto cursor-pointer"
                  title="Restore default St. Paul Secondary School crest"
                >
                  Reset Crest
                </button>
              )}
            </h3>
            
            <div className="flex gap-3 items-center bg-slate-950 p-2.5 rounded-lg border border-slate-850">
              <div className="relative shrink-0 w-11 h-11 bg-slate-900 rounded-lg border border-slate-800 flex items-center justify-center overflow-hidden">
                <SchoolLogo className="w-9 h-9" logoBase64={schoolLogo} />
              </div>
              <div className="flex-1 min-w-0">
                <span className="block text-[10px] uppercase font-bold text-slate-450 tracking-wider">Active Credentials Seal</span>
                <span className="block text-[8.5px] text-slate-500 truncate mt-0.5 leading-relaxed">
                  {schoolLogo ? 'Custom Uploaded Official Logo' : 'St. Paul Fallback Vector Crest'}
                </span>
              </div>
            </div>

            <div className="relative">
              <label 
                className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-slate-800 hover:bg-slate-755 text-slate-300 hover:text-slate-100 font-bold text-[10px] uppercase tracking-wider rounded-lg border border-slate-700 cursor-pointer text-center select-none transition-all duration-150"
              >
                <Upload className="w-3.5 h-3.5" /> Upload Brand Logo
                <input 
                  type="file" 
                  accept="image/png, image/jpeg, image/jpg, image/svg+xml" 
                  onChange={handleLogoUpload} 
                  className="hidden" 
                />
              </label>
            </div>
            <p className="text-[8.5px] leading-relaxed text-slate-450 font-mono">
              For best print results, replace the default logo with a transparent background PNG logo of at least 1000×1000 resolution (max 1.2MB). This dynamically applies the seal to clearance layouts, scan mobile links, and high-fidelity PDF exports.
            </p>
          </div>

          {/* PRINT ACTIONS AREA */}
          <div className="bg-slate-900 border border-indigo-505/20 bg-indigo-950/5 rounded-xl p-4 flex flex-col gap-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-100 flex items-center gap-1.5">
              <Printer className="w-4 h-4 text-indigo-400" /> Export Clearance Passes
            </h3>
            
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Export vector multi-page PDF documents or execute high-fidelity paper sheets via browser layout.
            </p>

            <div className="space-y-2 mt-1">
              {/* PDF Settings Layout select */}
              <div className="flex flex-col bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <label className="text-[9px] text-slate-500 font-bold uppercase tracking-wider font-mono">PDF Sheets Alignment Method:</label>
                <select
                  value={pdfLayoutMode}
                  onChange={(e) => setPdfLayoutMode(e.target.value as any)}
                  className="bg-transparent text-xs font-bold text-slate-200 uppercase mt-1 focus:outline-none"
                >
                  <option value="front-back-paired">Stacked (Front & Back Side-by-Side)</option>
                  <option value="printable-grid">Grid (8-Cards Duplex Mirrored Roster)</option>
                </select>
                <p className="text-[8.5px] text-slate-500 mt-1 leading-normal">
                  {pdfLayoutMode === 'front-back-paired' 
                    ? 'Best for direct single A4 handouts. Front is side-by-side with Back calendar.'
                    : 'Best for standard duplex printers. Generates Page 1 (Fronts) and Page 2 (Backs) paired.'}
                </p>
              </div>

              {/* Printing Option Select */}
              <div className="flex flex-col bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <label className="text-[9px] text-slate-500 font-bold uppercase tracking-wider font-mono">Printing Option:</label>
                <select
                  value={printSide}
                  onChange={(e) => setPrintSide(e.target.value as any)}
                  className="bg-transparent text-xs font-bold text-slate-220 uppercase mt-1 focus:outline-none"
                >
                  <option value="both">Print Front and Back</option>
                  <option value="front">Print Front Only</option>
                  <option value="back">Print Back Only</option>
                </select>
                <p className="text-[8.5px] text-slate-500 mt-1 leading-normal">
                  {printSide === 'both' 
                    ? 'Generates complete student clearance front and back card pages.'
                    : printSide === 'front'
                    ? 'Generates only front student ID and attendance calendar sheets.'
                    : 'Generates only payment logs and August validation sheets.'}
                </p>
              </div>

              {/* Progress feedback under generation */}
              {isGeneratingPdf && pdfProgress && (
                <div className="bg-indigo-950/40 p-2.5 rounded-lg border border-indigo-900/30 flex flex-col gap-1.5 text-[10px] font-mono">
                  <div className="flex justify-between font-bold text-indigo-300">
                    <span>COMPILING VECTOR BARCODES...</span>
                    <span>{pdfProgress.current} / {pdfProgress.total}</span>
                  </div>
                  <div className="h-1 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-all duration-100"
                      style={{ width: `${(pdfProgress.current / pdfProgress.total) * 100}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2">
                <button
                  onClick={handleTriggerPdfExport}
                  disabled={selectedIds.length === 0 || isGeneratingPdf}
                  className="w-full flex items-center justify-center gap-2 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-black text-xs uppercase tracking-wider rounded-lg border border-indigo-500 shadow-md transition-all duration-150 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Download PDF ({selectedIds.length} queued)
                </button>
                
                <button
                  onClick={handleTriggerWebPrint}
                  disabled={selectedIds.length === 0}
                  className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 border border-slate-700 font-black text-xs uppercase tracking-wider rounded-lg shadow-sm transition-all duration-150 cursor-pointer"
                >
                  <Printer className="w-4 h-4" /> Browser Page Handouts
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-center justify-center text-[9px] text-slate-500 leading-normal font-medium mt-1">
                <Info className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>Tick student checkboxes in the grid to queue their cards for printing.</span>
              </div>
            </div>

          </div>

        </section>

      </main>

      {/* INDIVIDUAL ADD / EDIT DIALOG FORM DRAWER */}
      {showFormModal && (() => {
        const parts = (formInputs.gradeClass || '').split(' ');
        const currentClass = parts[0] || 'S.1';
        const currentStream = parts.slice(1).join(' ') || 'A';

        return (
          <div className="no-print fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto py-8">
            <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-md w-full p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh] md:max-h-[85vh] overflow-y-auto scrollbar-thin">
              
              <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                <h3 className="text-sm font-black uppercase text-slate-100 tracking-wider">
                  {editingStudent ? 'Edit Student Details' : 'Register New Student'}
                </h3>
                <button
                  onClick={() => setShowFormModal(false)}
                  className="text-slate-500 hover:text-slate-300 transition-colors text-xs font-mono font-bold cursor-pointer"
                >
                  [ CLOSE ]
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleFormSubmit(e);
                }}
                className="space-y-4"
              >
                {/* Passport Photo Upload Zone */}
                <div className="flex items-center gap-4 bg-slate-950/45 p-3 rounded-lg border border-slate-850">
                  <div className="relative w-14 h-18 bg-slate-950 border-2 border-dashed border-slate-800 hover:border-indigo-500 flex flex-col items-center justify-center rounded cursor-pointer overflow-hidden transition shrink-0 group">
                    {formInputs.photo ? (
                      <>
                        <img src={formInputs.photo} alt="Passport photo" className="w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-slate-950/70 opacity-0 group-hover:opacity-100 flex items-center justify-center text-[8px] text-slate-300 font-bold transition-opacity">
                          CHANGE
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center text-center p-1">
                        <Upload className="w-4 h-4 text-slate-500 group-hover:text-indigo-400 mb-0.5" />
                        <span className="text-[7.5px] text-slate-500 font-bold uppercase tracking-tight leading-none text-center">ADD PHOTO</span>
                      </div>
                    )}
                    <input
                      type="file"
                      accept="image/png, image/jpeg, image/jpg"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        
                        const r = new FileReader();
                        r.onloadend = () => {
                          const base64Raw = r.result as string;
                          setPhotoRaw(base64Raw);
                          setPhotoZoom(1.0);
                          setPhotoPanX(0);
                          setPhotoPanY(0);
                          setPhotoWhiten(45);
                          setPhotoAutoCenter(true);
                          setPhotoFilter('studio');
                        };
                        r.readAsDataURL(file);
                      }}
                      className="absolute inset-0 opacity-0 cursor-pointer"
                    />
                  </div>
                  <div className="flex-1">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                      Student Passport Photo
                    </span>
                    <p className="text-[9.5px] text-slate-450 leading-snug mt-0.5">
                      Student photos should be uploaded in passport size with good lighting and at least 300×300 pixels. Base background is automatically centered, whitened, and color-balanced.
                    </p>
                    {formInputs.photo && (
                      <button
                        type="button"
                        onClick={() => {
                          setFormInputs(prev => ({ ...prev, photo: undefined }));
                          setPhotoRaw(null);
                        }}
                        className="text-[9px] text-rose-400 hover:text-rose-300 font-bold uppercase mt-1 inline-block"
                      >
                        Remove Photo
                      </button>
                    )}
                  </div>
                </div>

                {/* Real-time Portrait Enhancer Controls */}
                {photoRaw && (
                  <div className="bg-slate-950/60 border border-slate-850 rounded-lg p-3 space-y-3.5 shadow-inner">
                    <div className="flex items-center justify-between border-b border-slate-850/60 pb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                        <span className="text-[10px] font-black uppercase text-slate-300 tracking-wider">
                          Studio Portrait Enhancer
                        </span>
                      </div>
                      {isPhotoProcessing && (
                        <span className="text-[8.5px] font-mono text-indigo-400 uppercase font-black tracking-widest animate-pulse">
                          PROCESSING...
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-[10px] font-medium leading-none font-mono">
                      {/* Zoom Adjuster */}
                      <div className="flex flex-col gap-1 bg-slate-900/40 p-1.5 rounded border border-slate-850">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500 uppercase font-bold text-[8.5px]">Crop Zoom:</span>
                          <span className="text-indigo-400 font-bold">{photoZoom.toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min="0.5"
                          max="2.5"
                          step="0.05"
                          value={photoZoom}
                          onChange={(e) => setPhotoZoom(parseFloat(e.target.value))}
                          className="w-full accent-indigo-500 bg-slate-800 h-1 rounded cursor-pointer mt-1"
                        />
                      </div>

                      {/* Whiten Background Factor */}
                      <div className="flex flex-col gap-1 bg-slate-900/40 p-1.5 rounded border border-slate-850">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500 uppercase font-bold text-[8.5px]">White Background:</span>
                          <span className="text-indigo-400 font-bold">{photoWhiten}%</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="1"
                          value={photoWhiten}
                          onChange={(e) => setPhotoWhiten(parseInt(e.target.value))}
                          className="w-full accent-indigo-500 bg-slate-800 h-1 rounded cursor-pointer mt-1"
                        />
                      </div>

                      {/* Horizontal shift */}
                      <div className="flex flex-col gap-1 bg-slate-900/40 p-1.5 rounded border border-slate-850">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500 uppercase font-bold text-[8.5px]">Pan Horiz (X):</span>
                          <span className="text-indigo-400 font-bold">{photoPanX > 0 ? `+${photoPanX}` : photoPanX}px</span>
                        </div>
                        <input
                          type="range"
                          min="-300"
                          max="300"
                          step="1"
                          value={photoPanX}
                          onChange={(e) => setPhotoPanX(parseInt(e.target.value))}
                          className="w-full accent-indigo-500 bg-slate-800 h-1 rounded cursor-pointer mt-1"
                        />
                      </div>

                      {/* Vertical shift */}
                      <div className="flex flex-col gap-1 bg-slate-900/40 p-1.5 rounded border border-slate-850">
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500 uppercase font-bold text-[8.5px]">Pan Vert (Y):</span>
                          <span className="text-indigo-400 font-bold">{photoPanY > 0 ? `+${photoPanY}` : photoPanY}px</span>
                        </div>
                        <input
                          type="range"
                          min="-300"
                          max="300"
                          step="1"
                          value={photoPanY}
                          onChange={(e) => setPhotoPanY(parseInt(e.target.value))}
                          className="w-full accent-indigo-500 bg-slate-800 h-1 rounded cursor-pointer mt-1"
                        />
                      </div>
                    </div>

                    {/* Live Preview Filters Grid Selection */}
                    <div className="bg-slate-900/45 border border-slate-850 rounded-lg p-2.5 space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-[9px] text-slate-400 font-black uppercase tracking-wider">
                          Live Preview Studio Filters
                        </span>
                        <span className="text-[8px] font-mono text-slate-500 font-bold">
                          {FILTERS_LIST.find((f) => f.id === photoFilter)?.desc || ""}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-1.5">
                        {FILTERS_LIST.map((f) => {
                          const isActive = photoFilter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setPhotoFilter(f.id)}
                              className={`px-1 py-1 rounded border text-center transition-all flex flex-col justify-center items-center h-[38px] cursor-pointer overflow-hidden leading-tight ${
                                isActive
                                  ? "border-indigo-500 bg-indigo-500/25 text-indigo-200 shadow-md shadow-indigo-500/10 font-bold"
                                  : "border-slate-800 bg-slate-950/65 text-slate-400 hover:text-slate-200 hover:border-slate-700 font-medium"
                              }`}
                              title={f.desc}
                            >
                              <span className="text-[8px] tracking-tight">{f.name.split(" ")[0]}</span>
                              <span className="opacity-75 text-[6.5px] mt-0.5">{f.name.split(" ")[1] || ""}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-850/40">
                      <label className="flex items-center gap-1.5 select-none cursor-pointer">
                        <input
                          type="checkbox"
                          checked={photoAutoCenter}
                          onChange={(e) => setPhotoAutoCenter(e.target.checked)}
                          className="accent-indigo-500 rounded text-indigo-500 cursor-pointer w-3.5 h-3.5"
                        />
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider font-mono">
                          Auto Face Finder
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setPhotoZoom(1.0);
                          setPhotoPanX(0);
                          setPhotoPanY(0);
                          setPhotoWhiten(45);
                          setPhotoAutoCenter(true);
                          setPhotoFilter("studio");
                        }}
                        className="text-[8.5px] border border-slate-800 bg-slate-950 px-2 py-1 rounded text-slate-400 hover:text-slate-200 uppercase font-black"
                      >
                        Reset Sliders
                      </button>
                    </div>
                  </div>
                )}

                {/* Name */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Student Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="Enter full name"
                    value={formInputs.name}
                    onChange={(e) => setFormInputs(prev => ({ ...prev, name: e.target.value }))}
                    className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                  />
                </div>

                {/* Grid 2 Column for Class and Stream */}
                <div className="grid grid-cols-2 gap-3">
                  {/* Class selection dropdown */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Class *</label>
                    <select
                      value={currentClass}
                      onChange={(e) => {
                        const nextClass = e.target.value;
                        let nextStream = currentStream;
                        if (['S.5', 'S.6'].includes(nextClass)) {
                          if (!['Sciences', 'Arts'].includes(nextStream)) {
                            nextStream = 'Sciences';
                          }
                        } else {
                          if (!['A', 'B', 'C'].includes(nextStream)) {
                            nextStream = 'A';
                          }
                        }
                        setFormInputs(prev => ({ ...prev, gradeClass: `${nextClass} ${nextStream}`.trim() }));
                      }}
                      className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 uppercase font-black"
                    >
                      {['S.1', 'S.2', 'S.3', 'S.4', 'S.5', 'S.6'].map((clsOption) => (
                        <option key={clsOption} value={clsOption}>{clsOption}</option>
                      ))}
                    </select>
                  </div>

                  {/* Stream selective dropdown */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Stream *</label>
                    <select
                      value={currentStream}
                      onChange={(e) => {
                        const nextStream = e.target.value;
                        setFormInputs(prev => ({ ...prev, gradeClass: `${currentClass} ${nextStream}`.trim() }));
                      }}
                      className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-bold"
                    >
                      {['S.1', 'S.2', 'S.3', 'S.4'].includes(currentClass) ? (
                        ['A', 'B', 'C'].map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))
                      ) : (
                        ['Sciences', 'Arts'].map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))
                      )}
                    </select>
                  </div>
                </div>

                {/* Grid 2 Column for Gender & Boarding */}
                <div className="grid grid-cols-2 gap-3">
                  {/* Gender selection */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Gender *</label>
                    <select
                      value={formInputs.gender || 'Male'}
                      onChange={(e) => setFormInputs(prev => ({ ...prev, gender: e.target.value as 'Male' | 'Female' }))}
                      className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 font-bold uppercase"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>

                  {/* Boarding Type: Day Scholar or Hosteler */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Boarding Status</label>
                    <select
                      value={formInputs.boardingStatus}
                      onChange={(e) => setFormInputs(prev => ({ ...prev, boardingStatus: e.target.value as any }))}
                      className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.5 text-xs text-slate-350 focus:outline-none focus:border-indigo-500 uppercase font-semibold"
                    >
                      <option value="Boarder">Hosteler (Boarding)</option>
                      <option value="Day Scholar">Day Scholar</option>
                    </select>
                  </div>
                </div>

                {/* Remarks and Clearance fields */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Remarks / Note</label>
                  <input
                    type="text"
                    placeholder="e.g. Fees fully cleared, special note"
                    value={formInputs.remarks}
                    onChange={(e) => setFormInputs(prev => ({ ...prev, remarks: e.target.value }))}
                    className="w-full bg-slate-950 border border-slate-850 rounded-lg p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                {/* Status Selector */}
                <div className="bg-slate-950 p-4 rounded-lg border border-slate-850">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Overall Clearance Status</label>
                    <select
                      value={formInputs.isCleared ? "true" : "false"}
                      onChange={(e) => setFormInputs(prev => ({ ...prev, isCleared: e.target.value === "true" }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2.2 text-xs text-slate-200 focus:outline-none uppercase font-bold tracking-wider"
                    >
                      <option value="true">CLEARED ✔</option>
                      <option value="false">ON HOLD ✖</option>
                    </select>
                  </div>
                </div>

                <div className="flex gap-2.5 justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setShowFormModal(false)}
                    className="px-4 py-2 bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700 hover:text-slate-200 rounded-lg font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500 rounded-lg font-bold text-xs uppercase tracking-wider transition-colors shadow-sm cursor-pointer"
                  >
                    Save Registration
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MOBILE SCAN SIMULATOR SCREEN MODAL */}
      {scanModeStudent && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950 flex flex-col items-center justify-between p-4 md:p-6 overflow-y-auto select-none">
          {/* Top Bar Bar */}
          <div className="w-full max-w-md flex justify-between items-center border-b border-slate-850 pb-3">
            <div className="flex items-center gap-2 text-emerald-400 font-mono text-xs font-extrabold tracking-widest">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span>TERMINAL ACTIVE</span>
            </div>
            <button
              onClick={() => setScanModeStudent(null)}
              className="px-3 py-1 bg-slate-900 border border-slate-800 text-xs font-bold font-mono tracking-wider text-slate-400 hover:text-white rounded-md cursor-pointer"
            >
              EXIT SCANNER
            </button>
          </div>

          {/* Simulated scanning reader interface */}
          <div className="w-full max-w-xs flex-1 flex flex-col justify-center items-center py-6 gap-6">
            
            {/* Status indicator Ring */}
            <div className={`p-5 rounded-full border-[5px] flex items-center justify-center bg-slate-900 shadow-xl ${
              scanModeStudent.isCleared
                ? 'border-emerald-500 text-emerald-400 shadow-emerald-950/20'
                : 'border-rose-500 text-rose-400 shadow-rose-950/20'
            }`}>
              {scanModeStudent.isCleared ? (
                <CheckCircle2 className="w-16 h-16 animate-bounce" />
              ) : (
                <XCircle className="w-16 h-16 animate-pulse" />
              )}
            </div>

            {/* Clearance visual stamps */}
            <div className="text-center">
              <div className="text-[10px] tracking-widest text-slate-500 uppercase font-mono font-black">Clearance Verification</div>
              <h2 className="text-2xl font-black text-slate-100 tracking-tight mt-1">{scanModeStudent.name}</h2>
              <p className="text-xs text-indigo-400 font-mono font-bold mt-1 uppercase tracking-wider animate-pulse">
                {scanModeStudent.adminNo} • {scanModeStudent.gradeClass} • {scanModeStudent.boardingStatus === 'Boarder' ? 'HOSTELER' : 'DAY SCHOLAR'}
              </p>
            </div>

            {/* Verification Checklist cards */}
            <div className="w-full bg-slate-900 border border-slate-850 rounded-xl p-4">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-slate-400 font-mono">CLEARANCE STATUS:</span>
                <span className={`px-2.5 py-0.5 rounded font-black font-mono text-[10px] tracking-widest ${
                  scanModeStudent.isCleared
                    ? 'bg-emerald-950 text-emerald-400 border border-emerald-900/60'
                    : 'bg-rose-950 text-rose-400 border border-rose-900/60'
                }`}>
                  {scanModeStudent.isCleared ? 'CLEARED' : 'HOLD'}
                </span>
              </div>
            </div>

            {/* Interactive checkoff simulation back calendar view for phone layout */}
            <div className="w-full scale-[0.85] p-2 flex bg-slate-900 rounded-xl border border-slate-850">
              <ClearanceCard student={scanModeStudent} side="back" interactive={true} logoBase64={schoolLogo} />
            </div>

          </div>

          {/* Quick toggle list links */}
          <div className="w-full max-w-md bg-slate-900 border border-slate-850 rounded-xl p-3 text-[10px] font-mono leading-relaxed text-slate-500 text-center">
            <span>Scan simulator processes Code 39 laser signals against active school Term 2 caches. Daily register is manually initialed or punched on physical back dates.</span>
          </div>
        </div>
      )}

      {/* BULK PHOTOS MATCHING DIALOG */}
      <BulkPhotoMatcher 
        isOpen={showBulkPhotoMatcher} 
        onClose={() => setShowBulkPhotoMatcher(false)} 
        onImport={(newStudents) => {
          const newList = [...students, ...newStudents];
          handleSaveAndSync(newList);
        }} 
        existingCount={students.length} 
      />

      {/* HIDDEN PHYSICAL HIGH-FIDELITY WEB PRINT CONTAINER */}
      {/* Renders cards formatted for physical A4 papers in column grids */}
      <div id="print-section" className="hidden print:block bg-white text-black p-0">
        {(() => {
          // Calculate cardsPerPage dynamically based on the active layout options
          // to guarantee exactly 4 rows per page with ZERO blank space overflow:
          // In front-back-paired: 'both' outputs 4 cards per student (2 students = 8 cards = 4 rows total),
          // 'front' or 'back' outputs 2 cards per student (4 students = 8 cards = 4 rows total).
          // In printable-grid: always 4 students per page (4 students = 8 cards = 4 rows total).
          const cardsPerPage = pdfLayoutMode === 'front-back-paired' 
            ? (printSide === 'both' ? 2 : 4) 
            : 4;
            
          const pages: Student[][] = [];
          for (let i = 0; i < selectedStudentsData.length; i += cardsPerPage) {
            pages.push(selectedStudentsData.slice(i, i + cardsPerPage));
          }
 
          if (pdfLayoutMode === 'front-back-paired') {
            // Stacked pairs for handout
            return pages.map((pageStudents, pIdx) => (
              <div key={pIdx} className="print-page bg-white relative">
                {/* Horizontal cutting guide/crop lines spaced equally between rows */}
                <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '76.5mm' }} />
                <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '148.5mm' }} />
                <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '220.5mm' }} />

                {pageStudents.flatMap((student) => {
                  const items = [];
                  if (printSide === 'both' || printSide === 'front') {
                    items.push(
                      <div key={`print-front-${student.id}`} className="print-card-wrapper border border-slate-250">
                        <ClearanceCard student={student} side="front" logoBase64={schoolLogo} />
                      </div>,
                      <div key={`print-back-${student.id}`} className="print-card-wrapper border border-slate-250">
                        <ClearanceCard student={student} side="back" logoBase64={schoolLogo} />
                      </div>
                    );
                  }
                  if (printSide === 'both' || printSide === 'back') {
                    items.push(
                      <div key={`print-payment-${student.id}`} className="print-card-wrapper border border-slate-250">
                        <ClearanceCard student={student} side="payment-only" logoBase64={schoolLogo} />
                      </div>,
                      <div key={`print-august-${student.id}`} className="print-card-wrapper border border-slate-250">
                        <ClearanceCard student={student} side="august-only" logoBase64={schoolLogo} />
                      </div>
                    );
                  }
                  return items;
                })}
              </div>
            ));
          } else {
            // Duplex Roster layout sheets (4 students = 8 cards = 4 rows total)
            return pages.map((pageStudents, pIdx) => {
              const sheets = [];
 
              if (printSide === 'both' || printSide === 'front') {
                // Sheet Front side: Side-by-side Back and Front cards (matches folder layout)
                sheets.push(
                  <div key={`print-grid-front-${pIdx}`} className="print-page bg-white relative">
                    {/* Horizontal cutting guide/crop lines spaced equally between rows */}
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '76.5mm' }} />
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '148.5mm' }} />
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '220.5mm' }} />

                    {pageStudents.flatMap((student) => [
                      <div key={`duplex-f-back-${student.id}`} className="print-card-wrapper border border-slate-200">
                        <ClearanceCard student={student} side="back" logoBase64={schoolLogo} />
                      </div>,
                      <div key={`duplex-f-front-${student.id}`} className="print-card-wrapper border border-slate-200">
                        <ClearanceCard student={student} side="front" logoBase64={schoolLogo} />
                      </div>
                    ])}
                  </div>
                );
              }
 
              if (printSide === 'both' || printSide === 'back') {
                // Sheet Back side (Mirrored horizontally for double-sided printers alignment!)
                sheets.push(
                  <div key={`print-grid-back-${pIdx}`} className="print-page bg-white relative">
                    {/* Horizontal cutting guide/crop lines spaced equally between rows */}
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '76.5mm' }} />
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '148.5mm' }} />
                    <div className="absolute left-[3mm] right-[3mm] h-0 border-t border-dashed border-slate-300 pointer-events-none z-50" style={{ top: '220.5mm' }} />

                    {pageStudents.flatMap((student) => [
                      <div key={`duplex-b-pay-${student.id}`} className="print-card-wrapper border border-slate-200">
                        <ClearanceCard student={student} side="payment-only" logoBase64={schoolLogo} />
                      </div>,
                      <div key={`duplex-b-aug-${student.id}`} className="print-card-wrapper border border-slate-200">
                        <ClearanceCard student={student} side="august-only" logoBase64={schoolLogo} />
                      </div>
                    ])}
                  </div>
                );
              }
 
              return sheets;
            });
          }
        })()}
      </div>

    </div>
  );
}
