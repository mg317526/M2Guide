import { create } from "zustand";

interface UiState {
  selectedCategoryPath: string | null;
  activeCommandId: number | null;
  searchText: string;
  customModalOpen: boolean;
  editingCustomCommandId: number | null;
  setSelectedCategoryPath: (path: string | null) => void;
  setActiveCommandId: (id: number | null) => void;
  setSearchText: (value: string) => void;
  openCustomModal: (commandId?: number | null) => void;
  closeCustomModal: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  selectedCategoryPath: null,
  activeCommandId: null,
  searchText: "",
  customModalOpen: false,
  editingCustomCommandId: null,
  setSelectedCategoryPath: (selectedCategoryPath) => set({ selectedCategoryPath }),
  setActiveCommandId: (activeCommandId) => set({ activeCommandId }),
  setSearchText: (searchText) => set({ searchText }),
  openCustomModal: (editingCustomCommandId = null) =>
    set({ customModalOpen: true, editingCustomCommandId }),
  closeCustomModal: () => set({ customModalOpen: false, editingCustomCommandId: null })
}));
