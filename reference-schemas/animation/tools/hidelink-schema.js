'use strict';

/*
 * Schema for Hide/HideCtrlData.hidelink.jsfb (WWE 2K26), transcribed from
 * .local/addons-analysis/meta2-release-build/schemas/group-4/
 * Data_HideCtrlData.hidelink_WWE2K26.fbs.
 *
 * Field types:
 *   'ulong' | 'uint' | 'ushort' | 'ubyte' | 'byte' | 'bool'
 *   'vec:uint' | 'vec:ulong'          scalar vectors
 *   'vec:table'                       vector of table offsets (entry list)
 *   'table'                           sub-table (schema in `sub`)
 */

const HIDE_DATA = {
  name: 'Hide_Data',
  fields: {
    0: { t: 'byte', def: -1 },
    1: { t: 'byte', def: -1 },
    2: { t: 'vec:uint' },
    3: { t: 'ubyte', def: 0 },
    4: { t: 'ubyte', def: 0 },
    5: { t: 'ubyte', def: 0 },
    6: { t: 'ubyte', def: 0 },
    7: { t: 'ushort', def: 65535 },
    8: { t: 'vec:uint' },
    9: { t: 'ubyte', def: 0 },
    10: { t: 'uint', def: 0 },
    11: { t: 'uint', def: 0xffffffff },
    12: { t: 'uint', def: 0xffffffff },
    13: { t: 'uint', def: 0xffffffff },
    14: { t: 'uint', def: 0xffffffff },
    15: { t: 'uint', def: 0xffffffff },
    16: { t: 'ulong', def: 0 },
    17: { t: 'vec:ulong' },
  },
};

const EMPTY = { name: 'Empty_Table', fields: {} };

function entry(name, fields) {
  const out = { name, fields: {} };
  for (const [id, spec] of Object.entries(fields)) {
    const def = spec.def === undefined ? 0 : spec.def;
    if (spec.t === 'table') out.fields[id] = { t: 'table', sub: spec.sub, def: null };
    else out.fields[id] = { t: spec.t, def };
  }
  return out;
}

const tbl0 = () => entry('Tbl_0_Data', { 0: { t: 'ulong' }, 1: { t: 'byte', def: -1 }, 2: { t: 'vec:ulong' }, 3: { t: 'bool' } });
const tblU3A = () => entry('Tbl_U3_A_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'byte', def: -1 }, 3: { t: 'uint' }, 4: { t: 'table', sub: HIDE_DATA } });
const generic = () => entry('Generic_Table_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'uint' }, 3: { t: 'table', sub: HIDE_DATA } });
const tblU5 = () => entry('Tbl_U5_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'byte', def: -1 }, 3: { t: 'uint' }, 4: { t: 'ulong' }, 5: { t: 'byte', def: 0 }, 6: { t: 'table', sub: HIDE_DATA } });
const tblU6 = () => entry('Tbl_U6_Data', { 0: { t: 'ulong' }, 1: { t: 'ubyte' }, 2: { t: 'uint', def: 0xffffffff }, 3: { t: 'table', sub: HIDE_DATA } });
const dead = () => entry('Tbl_8_Data', { 0: { t: 'ulong' }, 1: { t: 'ubyte' }, 2: { t: 'table', sub: EMPTY } });
const tblU9 = () => entry('Tbl_U9_Data', {
  0: { t: 'ulong' }, 1: { t: 'ubyte' }, 2: { t: 'byte', def: -1 },
  3: { t: 'table', sub: EMPTY }, 4: { t: 'table', sub: EMPTY }, 5: { t: 'table', sub: EMPTY },
  6: { t: 'table', sub: HIDE_DATA },
});
const tbl1 = () => entry('Tbl_1_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'ushort', def: 65535 }, 3: { t: 'table', sub: HIDE_DATA } });
const tbl11 = () => entry('Tbl_11_Data', { 0: { t: 'ulong' }, 1: { t: 'uint', def: 0xffffffff }, 2: { t: 'byte', def: -1 }, 3: { t: 'uint' }, 4: { t: 'table', sub: HIDE_DATA } });
const tbl12 = () => entry('Tbl_12_Data', { 0: { t: 'ulong' }, 1: { t: 'byte', def: 0 }, 2: { t: 'uint', def: 0xffffffff }, 3: { t: 'uint' }, 4: { t: 'table', sub: HIDE_DATA } });
const gt2c = () => entry('GT2_C_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'ubyte' }, 3: { t: 'table', sub: HIDE_DATA } });
const wrestler = () => entry('wrestler_data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'ushort' }, 3: { t: 'uint' }, 4: { t: 'table', sub: HIDE_DATA } });
const gt2a = () => entry('GT2_A_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'uint' }, 3: { t: 'table', sub: HIDE_DATA } });
const gt2b = () => entry('GT2_B_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'ushort' }, 3: { t: 'table', sub: HIDE_DATA } });
const tblU3B = () => entry('Tbl_U3_B_Data', { 0: { t: 'ulong' }, 1: { t: 'uint' }, 2: { t: 'uint' }, 3: { t: 'uint' }, 4: { t: 'table', sub: HIDE_DATA } });
const tblU26 = () => entry('Tbl_U26_Data', { 0: { t: 'byte', def: -1 }, 1: { t: 'uint' }, 2: { t: 'uint' } });
const tblU27 = () => entry('Tbl_U27_Data', { 0: { t: 'byte', def: -1 }, 1: { t: 'uint' } });
const tblU29 = () => entry('Tbl_U29_Data', { 0: { t: 'byte', def: -1 }, 1: { t: 'uint' } });

// Root field index -> entry schema and the RootObject field name.
const SECTIONS = [
  ['u0', tbl0], ['arena', tbl1], ['u2', tbl0], ['u3', tblU3A], ['belts', generic],
  ['cas_z', tblU5], ['online', tblU6], ['crowd', tblU6], ['u8', dead], ['ringside_pass', tblU9],
  ['u10', dead], ['logos', tbl11], ['moves', tbl12], ['payback', gt2c], ['wrestlers', wrestler],
  ['misc', gt2a], ['u16', dead], ['entrance', gt2b], ['victory', gt2a], ['lighting', gt2a],
  ['firework', gt2a], ['music', tblU3B], ['graphics', gt2a], ['motion', gt2b], ['u24', gt2a],
  ['stable', gt2a], ['u26', tblU26], ['category', tblU27], ['u28', gt2a], ['status', tblU29],
  ['battle_pass', tblU6], ['u31', dead], ['u32', tblU6], ['u33', tblU3B],
];

const ROOT = { name: 'RootObject', fields: {} };
SECTIONS.forEach(([, factory], index) => {
  ROOT.fields[index] = { t: 'vec:table', entry: factory };
});

const SCALAR_WIDTH = { byte: 1, ubyte: 1, bool: 1, ushort: 2, uint: 4, ulong: 8 };

module.exports = { ROOT, SECTIONS, HIDE_DATA, EMPTY, SCALAR_WIDTH };
