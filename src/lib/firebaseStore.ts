import { collection, doc, getDocs, getDoc, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError, ensureSignedIn } from './firebase.ts';
import { Student } from '../types.ts';
import { ClassTheme } from '../utils/classColors.ts';

const STUDENTS_COLL = 'students';
const BRANDING_COLL = 'branding';
const THEMES_COLL = 'classThemes';

/**
 * Loads all student records from Cloud Firestore.
 * If empty/offline, can fallback to local or pre-populated values.
 */
export async function loadStudentsFromFirestore(): Promise<Student[]> {
  try {
    await ensureSignedIn();
    const querySnapshot = await getDocs(collection(db, STUDENTS_COLL));
    const list: Student[] = [];
    querySnapshot.forEach((doc) => {
      const data = doc.data();
      list.push({
        id: doc.id,
        adminNo: data.adminNo || '',
        name: data.name || '',
        gender: data.gender || 'Male',
        gradeClass: data.gradeClass || '',
        boardingStatus: data.boardingStatus || 'Boarder',
        isCleared: !!data.isCleared,
        gateClearanceDate: data.gateClearanceDate,
        mealsClearanceDate: data.mealsClearanceDate,
        remarks: data.remarks,
        photo: data.photo
      });
    });
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, STUDENTS_COLL);
  }
}

/**
 * Saves/Synchronizes the entire list of students in Firestore.
 * Performs a highly-efficient incremental write/delete batch to avoid 
 * redudant read/write limits.
 */
export async function saveStudentsToFirestore(allStudents: Student[]): Promise<void> {
  try {
    await ensureSignedIn();
    
    // First read what's currently in Firestore to identify deletes
    const querySnapshot = await getDocs(collection(db, STUDENTS_COLL));
    const currentDocIds = new Set<string>();
    querySnapshot.forEach((doc) => {
      currentDocIds.add(doc.id);
    });

    const batch = writeBatch(db);

    // Add or set incoming students
    allStudents.forEach((std) => {
      const docRef = doc(db, STUDENTS_COLL, std.id);
      batch.set(docRef, {
        id: std.id,
        adminNo: std.adminNo || '',
        name: std.name || '',
        gender: std.gender || 'Male',
        gradeClass: std.gradeClass || '',
        boardingStatus: std.boardingStatus || 'Boarder',
        isCleared: !!std.isCleared,
        ...(std.gateClearanceDate ? { gateClearanceDate: std.gateClearanceDate } : {}),
        ...(std.mealsClearanceDate ? { mealsClearanceDate: std.mealsClearanceDate } : {}),
        ...(std.remarks ? { remarks: std.remarks } : {}),
        ...(std.photo ? { photo: std.photo } : {})
      });
      currentDocIds.delete(std.id);
    });

    // Delete any documents remaining in the set as they are now deleted in the client list
    currentDocIds.forEach((idToDelete) => {
      const docRef = doc(db, STUDENTS_COLL, idToDelete);
      batch.delete(docRef);
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, STUDENTS_COLL);
  }
}

/**
 * Saves an individual student record.
 */
export async function saveStudentInFirestore(std: Student): Promise<void> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, STUDENTS_COLL, std.id);
    await setDoc(docRef, {
      id: std.id,
      adminNo: std.adminNo || '',
      name: std.name || '',
      gender: std.gender || 'Male',
      gradeClass: std.gradeClass || '',
      boardingStatus: std.boardingStatus || 'Boarder',
      isCleared: !!std.isCleared,
      ...(std.gateClearanceDate ? { gateClearanceDate: std.gateClearanceDate } : {}),
      ...(std.mealsClearanceDate ? { mealsClearanceDate: std.mealsClearanceDate } : {}),
      ...(std.remarks ? { remarks: std.remarks } : {}),
      ...(std.photo ? { photo: std.photo } : {})
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${STUDENTS_COLL}/${std.id}`);
  }
}

/**
 * Deletes an individual student record.
 */
export async function deleteStudentInFirestore(studentId: string): Promise<void> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, STUDENTS_COLL, studentId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${STUDENTS_COLL}/${studentId}`);
  }
}

/**
 * Loads the official school logo branding.
 */
export async function loadBrandingFromFirestore(): Promise<{ logo: string; logoCleaned: boolean } | null> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, BRANDING_COLL, 'school');
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      return {
        logo: data.logo || '',
        logoCleaned: !!data.logoCleaned
      };
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${BRANDING_COLL}/school`);
  }
}

/**
 * Saves the official school logo branding.
 */
export async function saveBrandingToFirestore(logo: string, logoCleaned: boolean): Promise<void> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, BRANDING_COLL, 'school');
    await setDoc(docRef, {
      logo,
      logoCleaned,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${BRANDING_COLL}/school`);
  }
}

/**
 * Deletes the official school branding, restoring defaults.
 */
export async function deleteBrandingFromFirestore(): Promise<void> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, BRANDING_COLL, 'school');
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${BRANDING_COLL}/school`);
  }
}

/**
 * Loads custom class themes mapping.
 */
export async function loadClassThemesFromFirestore(): Promise<Record<string, ClassTheme> | null> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, THEMES_COLL, 'custom');
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      return data.themes || null;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${THEMES_COLL}/custom`);
  }
}

/**
 * Saves custom class themes mapping.
 */
export async function saveClassThemesToFirestore(themes: Record<string, ClassTheme>): Promise<void> {
  try {
    await ensureSignedIn();
    const docRef = doc(db, THEMES_COLL, 'custom');
    await setDoc(docRef, {
      themes,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${THEMES_COLL}/custom`);
  }
}
