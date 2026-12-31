// @ts-nocheck -- TODO: fix remaining type errors (generateSaveData/setProjectName JSDoc types) and remove
/* eslint-disable guard-for-in */
/* eslint-disable no-bitwise */
/* eslint-disable import/no-cycle */
/* eslint-disable no-restricted-globals */
/* eslint-disable no-alert */
import { resetScopeList, scopeList, newCircuit } from "../circuit";
import { showMessage, showError, generateId } from "../utils";
import { checkIfBackup, backUp } from "./backupCircuit";
import { simulationArea } from "../simulationArea";
import { generateSaveData, getProjectName, setProjectName, getTabsOrder } from "./save";
import { update, updateSubcircuitSet } from "../engine";
import load from "./load";
import { SimulatorStore } from "#/store/SimulatorStore/SimulatorStore";
import { confirmOption } from "#/utils/confirm";

/**
 * Helper function to recover unsaved data
 * @category data
 */
export async function recoverProject() {
  const recoverData = localStorage.getItem("recover");

  if (!recoverData) {
    showError("No recover project found");
    return;
  }

  let data: any;
  try {
    data = JSON.parse(recoverData);
  } catch (parseError) {
    showError("Recovery data is corrupted and cannot be parsed");
    localStorage.removeItem("recover");
    console.error("Parse error:", parseError);
    return;
  }

  if (!data || typeof data !== "object") {
    showError("Recovery data is invalid");
    localStorage.removeItem("recover");
    return;
  }

  if (!data.scopes || !Array.isArray(data.scopes) || data.scopes.length === 0) {
    showError("Recovery data contains no valid circuits");
    localStorage.removeItem("recover");
    return;
  }

  const projectName = data.name || "Untitled";

  let confirmed: string | boolean;
  try {
    confirmed = await confirmOption(`Would you like to recover: ${projectName}?`);
  } catch (confirmError) {
    showError("Recovery confirmation failed");
    console.error("Confirm error:", confirmError);
    return;
  }

  if (!confirmed) {
    // Keep recovery data so the user can retry via Project → Recover Project
    return;
  }

  try {
    load(data);
    showMessage(`Project "${projectName}" recovered successfully`);
    localStorage.removeItem("recover");
  } catch (loadError) {
    showError("Failed to load recovered project");
    console.error("Load error:", loadError);
  }
}

/**
 * Prompt to restore from localStorage
 * @category data
 */
export function openOffline() {
  const simulatorStore = SimulatorStore();
  simulatorStore.dialogBox.open_project_dialog = true;
  /*
    $('#openProjectDialog').empty()
    const projectList = JSON.parse(localStorage.getItem('projectList'))
    let flag = true
    for (id in projectList) {
        flag = false
        $('#openProjectDialog').append(
            `<label class="option custom-radio"><input type="radio" name="projectId" value="${id}" />${projectList[id]}<span></span><i class="fa fa-trash deleteOfflineProject" onclick="deleteOfflineProject('${id}')"></i></label>`
        )
    }
    if (flag)
        $('#openProjectDialog').append(
            '<p>Looks like no circuit has been saved yet. Create a new one and save it!</p>'
        )
    $('#openProjectDialog').dialog({
        resizable: false,
        width: 'auto',
        buttons: !flag
            ? [
                  {
                      id: 'Open_offline_btn',
                      text: 'Open Project',
                      click() {
                          if (!$('input[name=projectId]:checked').val()) return
                          load(
                              JSON.parse(
                                  localStorage.getItem(
                                      $('input[name=projectId]:checked').val()
                                  )
                              )
                          )
                          window.projectId = $(
                              'input[name=projectId]:checked'
                          ).val()
                          $(this).dialog('close')
                      },
                  },
              ]
            : [],
    })
    */
}
/**
 * Flag for project saved or not
 * @category data
 */
let projectSaved = true;
export function projectSavedSet(param: boolean) {
  projectSaved = param;
}

/**
 * Helper function to store to localStorage -- needs to be deprecated/removed
 * @category data
 */
export async function saveOffline() {
  const data = await generateSaveData("");
  if (data instanceof Error) return;
  if (!projectId) projectId = generateId();
  localStorage.setItem(projectId, JSON.stringify(data));
  const projectList = localStorage.getItem("projectList");
  const temp = projectList ? JSON.parse(projectList) : {};
  temp[projectId] = getProjectName();
  localStorage.setItem("projectList", JSON.stringify(temp));
  showMessage(`We have saved your project: ${getProjectName()} in your browser's localStorage`);
}

/**
 * Checks if any circuit has unsaved data
 * @category data
 */
function checkToSave() {
  let saveFlag = false;
  // eslint-disable-next-line no-restricted-syntax
  for (const id in scopeList) {
    saveFlag = saveFlag || checkIfBackup(scopeList[id]);
  }
  return saveFlag;
}

/**
 * Prompt user to save data if unsaved
 * @category data
 */
window.onbeforeunload = function (e?: BeforeUnloadEvent) {
  if (projectSaved || embed) return;

  if (!checkToSave()) return;

  try {
    const data: {
      name: string;
      timePeriod: number;
      clockEnabled: boolean;
      focussedCircuit: string | number | undefined;
      orderedTabs: string[];
      scopes: unknown[];
    } = {
      name: getProjectName() || "Untitled",
      timePeriod: simulationArea.timePeriod,
      clockEnabled: simulationArea.clockEnabled,
      focussedCircuit: globalScope?.id,
      orderedTabs: (() => {
        try {
          return getTabsOrder() || [];
        } catch {
          return [];
        }
      })(),
      scopes: [],
    };

    // Save scopes in dependency-first order (subcircuits before parents),
    // mirroring the topological traversal in generateSaveData, so that
    // recovery loading resolves subcircuit references correctly.
    const dependencyList: { [key: string]: string[] } = {};
    const completed: { [key: string]: boolean } = {};

    // eslint-disable-next-line no-restricted-syntax
    for (const id in scopeList) {
      dependencyList[id] = scopeList[id].getDependencies();
    }

    const saveScope = (id: string) => {
      if (!scopeList[id] || completed[id]) return;
      const deps = dependencyList[id] || [];
      for (let i = 0; i < deps.length; i++) {
        saveScope(deps[i]);
      }
      completed[id] = true;
      updateSubcircuitSet(true);
      update(scopeList[id], true);
      data.scopes.push(backUp(scopeList[id]));
    };

    // eslint-disable-next-line no-restricted-syntax
    for (const id in scopeList) {
      saveScope(id);
    }

    localStorage.setItem("recover", JSON.stringify(data));
  } catch {
    // Continue unload prompt even if localStorage quota fails
  }

  if (e) {
    e.preventDefault();
    // eslint-disable-next-line no-param-reassign
    e.returnValue = "";
  }
  // eslint-disable-next-line consistent-return
  return "";
};

/**
 * Function to clear project
 */
export async function clearProject() {
  if (await confirmOption("Would you like to clear the project?")) {
    globalScope = undefined;
    resetScopeList();
    // $('.circuits').remove()
    newCircuit("main");
    showMessage("Your project is as good as new!");
  }
}

/**
 Function used to start a new project while prompting confirmation from the user
 */
export async function newProject(verify: boolean) {
  if (
    verify ||
    projectSaved ||
    !checkToSave() ||
    (await confirmOption("What you like to start a new project? Any unsaved changes will be lost."))
  ) {
    clearProject();
    localStorage.removeItem("recover");
    const baseUrl =
      window.location.origin !== "null" ? window.location.origin : "http://localhost:4000";
    window.location.assign(`${baseUrl}/simulatorvue/`);

    setProjectName(undefined);
    projectId = generateId();
    showMessage("New Project has been created!");
  }
}
