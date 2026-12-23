// Builds small synthetic .xbk backups (no real site data) for the tests.

const SCHEMA = `
CREATE TABLE ObjectType(Id INTEGER PRIMARY KEY, Name TEXT, DisplayName TEXT, Description TEXT, Icon TEXT, Base TEXT, IsAbstract INTEGER, DefaultProperty TEXT, Version INTEGER);
CREATE TABLE ObjectTypeAncestor(Id INTEGER PRIMARY KEY, ChildId INTEGER, AncestorId INTEGER);
CREATE TABLE UnitCategory (Id INTEGER PRIMARY KEY, Name TEXT, DisplayName TEXT, Description TEXT, Icon TEXT, DefaultSI_UnitId INTEGER, DefaultUS_UnitId INTEGER);
CREATE TABLE Unit (Id INTEGER, UnitCategoryId INTEGER, Name TEXT, DisplayName TEXT, Description TEXT, ConversionFactor REAL, TypeSystem INTEGER, PrefixFactor INTEGER, PRIMARY KEY(UnitCategoryId, Id));
CREATE TABLE PropertyType (Id INTEGER PRIMARY KEY, Name TEXT, DisplayName TEXT, Description TEXT, Icon TEXT, Base TEXT, RegExp TEXT, IsAbstract INTEGER, IsTranslated INTEGER, EnumType INTEGER);
CREATE TABLE EnumItem (Id INTEGER PRIMARY KEY, PropertyTypeId INTEGER, Value INTEGER, Name TEXT);
CREATE TABLE Property (Id INTEGER PRIMARY KEY, ObjectTypeId INTEGER, PropertyClass INTEGER, Name TEXT, DisplayName TEXT, Description TEXT, TypeName TEXT, UnitId INTEGER, GroupNo INTEGER, Visibility INTEGER, Scope INTEGER, Uniqueness INTEGER, InitValue TEXT, InitValueDataType INTEGER, IsInitValueNull INTEGER, VRTInitValue TEXT, VRTInitValueDataType INTEGER, IsVRTInitValueNull INTEGER, VRTPriority INTEGER, VRTRetainLevel INTEGER, ObjectFilter TEXT, ParameterFlags INTEGER, VariableFlags INTEGER);
CREATE TABLE ObjectInstance (Id INTEGER PRIMARY KEY AUTOINCREMENT, ParentId INTEGER, TypeName TEXT, NAME TEXT, DESCR TEXT, OIFLAGS INTEGER, ObjectChangeFlags INTEGER, GUID TEXT, LASTMOD INTEGER, VERSION INTEGER);
CREATE TABLE ObjectInstancePath (Id INTEGER PRIMARY KEY, Path TEXT, MarkForDelete INTEGER);
CREATE TABLE PropertyInstance (Id INTEGER PRIMARY KEY AUTOINCREMENT, ObjectInstanceId INTEGER, Name TEXT, PropertyClass INTEGER, TypeName TEXT, UnitId INTEGER, DataType INTEGER, IntValue INTEGER, RealValue REAL, StringValue TEXT, NullIs INTEGER, IsTypeNameConfigured INTEGER, IsReadOnly INTEGER, VrtVariableReference INTEGER, VrtRetainLevel INTEGER, Flags INTEGER);
CREATE TABLE ConfiguredVariableValue (ObjectInstanceId INTEGER, Name TEXT, DataType INTEGER, IntValue INTEGER, RealValue REAL, StringValue TEXT, NullIs INTEGER, PRIMARY KEY (ObjectInstanceId, Name));
CREATE TABLE ForcedVariables (ObjectInstanceId INTEGER, Name TEXT, DataType INTEGER, IntValue INTEGER, RealValue REAL, StringValue TEXT, NullIs INTEGER, PRIMARY KEY (ObjectInstanceId, Name));
CREATE TABLE BindingEntry (Id INTEGER PRIMARY KEY AUTOINCREMENT, SubjectId INTEGER, SubjectPropertyId INTEGER, TargetId INTEGER, TargetProperty TEXT, Locked INTEGER, Disabled INTEGER, ValidState INTEGER, InvalidCode INTEGER, TransferState INTEGER, TransferRate INTEGER, DeltaFilter REAL, Retransmit INTEGER, ForeignReference TEXT);
`;

const TYPES = [
  [1, "server.AS-P", "Automation Server", ""],
  [2, "system.base.Folder", "Folder", ""],
  [3, "io.point.CurrentInput", "Current input", "io.point.IOPoint"],
  [4, "io.point.IOPoint", "IO point", ""],
  [5, "server.point.AV", "Analog Value", ""],
  [6, "script.Program", "Script Program", ""],
  [7, "system.placeholder.Nonexist", "Placeholder", ""],
  [9, "alarm.ChangeOfState", "Change of state alarm", ""],
  [10, "trend.log.Interval", "Interval trend log", ""],
  [11, "modbus.network.MasterDevice", "Modbus master device", ""],
  [12, "modbus.network.TCPDevice", "Modbus TCP device", ""],
  [13, "modbus.folder.SlaveFolder", "Modbus slave folder", ""],
  [14, "script.Function", "Script Function", ""],
  [15, "alarm.OutOfRange", "Out of range alarm", ""],
  [17, "bacnet.point.analog.Value", "BACnet analog value", ""],
  [18, "account.NSPUserAccount", "User account", ""],
  [20, "account.PathPermission", "Permission", ""],
  [19, "system.time.TimeZone", "Time zone", ""],
];

/**
 * @param {object} v variation: { revision, scale, setpoint, script, dropTrend, binding, forced, udtType }
 * and, all optional: server, time (markers); descr, forcedIo, dropIo, dropAlarm, dropLog, logName;
 * logSource (object the trend log reads), logDisabled, programDisabled (bindings);
 * alarmType; serverProps (name → value on the server object); meter (type of a Modbus device),
 * meterIp, meterFolder (type); functionCode; external (the trend log reads another server);
 * logEnabled, programEnabled, alarmDisabled, ioOverride (booleans; null = stored without a value);
 * logRate (transfer rate), logDelta (delta filter); bacnet ({ property: value } of a BACnet value);
 * diagram (text of an .aut: adds the Function Block program "Pump control", its input Run bound to PT-01);
 * user (account name), permission (name of a permission of that user); timeZone; appDescr (description of the Application folder)
 */
export async function makeBackup(env, v) {
  const db = new env.SQL.Database();
  db.exec(SCHEMA);
  const udtType = v.udtType;
  for (const [id, name, disp, base] of [
    ...TYPES,
    [8, udtType, "Script Program", "script.Program"],
    [16, `${udtType}fn`, "Script Function", "script.Function"],
  ])
    db.run("insert into ObjectType(Id,Name,DisplayName,Base) values (?,?,?,?)", [id, name, disp, base]);
  db.run("insert into ObjectTypeAncestor(ChildId,AncestorId) values (3,4),(8,6),(16,14)");
  db.run("insert into UnitCategory(Id,Name) values (1,'none'),(6,'current'),(26,'pressure')");
  db.run("insert into Unit values (1,1,'NoUnit','NoUnit','',1,2,1),(1,6,'A','A','',1,2,1),(3,26,'kPa','kPa','',1,2,1)");
  db.run("insert into PropertyType(Id,Name,Base,EnumType) values (1,'io.pt.InputChannelEnum','system.pt.Int8',1)");
  db.run("insert into EnumItem(PropertyTypeId,Value,Name) values (1,1,'In1'),(1,2,'In2')");
  const kPa = 26 * 65536 + 3,
    mA = (0xfd << 24) | (6 << 16) | 1 | 0;
  db.run(
    `insert into Property(ObjectTypeId,PropertyClass,Name,DisplayName,TypeName,UnitId,InitValue,InitValueDataType,IsInitValueNull,IsVRTInitValueNull) values
    (3,0,'EngTopOfScale','Engineering scale top','system.pt.Float',?, '0',4,0,1),
    (3,0,'ElecTopOfScale','Electrical scale top','system.pt.Float',?, '20',4,0,1),
    (3,0,'InputChannelNumber','Channel','io.pt.InputChannelEnum',65537,'1',2,0,1),
    (5,6,'Value','Value','system.pt.Double',65537,null,0,1,1),
    (8,0,'File','File','system.pt.String',65537,null,6,1,1),
    (8,6,'Input1','Input1','system.pt.Float',65537,null,0,1,1)`,
    [kPa, mA],
  );

  let id = 0;
  const obj = (parent, type, name, descr = "") => {
    db.run("insert into ObjectInstance(Id,ParentId,TypeName,NAME,DESCR) values (?,?,?,?,?)", [++id, parent, type, name, descr]);
    return id;
  };
  const prop = (oid, name, cls, tn, unit, dt, iv, rv, sv) => {
    db.run(
      "insert into PropertyInstance(ObjectInstanceId,Name,PropertyClass,TypeName,UnitId,DataType,IntValue,RealValue,StringValue,NullIs) values (?,?,?,?,?,?,?,?,?,0)",
      [oid, name, cls, tn, unit, dt, iv, rv, sv],
    );
    return db.exec("select last_insert_rowid()")[0].values[0][0];
  };
  const flag = (oid, name, cls, on) => {
    if (on === undefined) return;
    db.run(
      "insert into PropertyInstance(ObjectInstanceId,Name,PropertyClass,TypeName,UnitId,DataType,IntValue,NullIs) values (?,?,?,'system.pt.Boolean',65537,1,?,?)",
      [oid, name, cls, on === null ? null : Number(on), on === null ? 1 : 0],
    );
  };
  const root = obj(0, "server.AS-P", "~", "Test server");
  const io = obj(root, "system.base.Folder", "IO Bus");
  const app = obj(root, "system.base.Folder", "Application", v.appDescr ?? "");
  const pt = obj(io, "io.point.CurrentInput", "PT-01", v.descr ?? "Supply pressure");
  prop(pt, "EngTopOfScale", 0, "system.pt.Float", kPa, 4, null, v.scale, null);
  prop(pt, "InputChannelNumber", 0, "io.pt.InputChannelEnum", 65537, 2, 2, null, null);
  const sp = obj(app, "server.point.AV", "Setpoint", "Pressure setpoint");
  const spValue = prop(sp, "Value", 6, "system.pt.Double", 65537, 0, null, null, null);
  db.run("insert into ConfiguredVariableValue values (?,?,?,?,?,?,0)", [sp, "Value", 5, null, v.setpoint, null]);
  if (v.forced) db.run("insert into ForcedVariables values (?,?,?,?,?,?,0)", [sp, "Value", 5, null, 1, null]);
  if (v.forcedIo) db.run("insert into ForcedVariables values (?,?,?,?,?,?,0)", [pt, "Value", 5, null, 1, null]);
  if (!v.dropIo) obj(io, "io.point.CurrentInput", "PT-02", "Return pressure");
  const helper = v.dropTrend ? null : obj(app, "server.point.AV", "Trend helper", "Only in old");
  if (!v.dropAlarm)
    flag(obj(app, v.alarmType ?? "alarm.ChangeOfState", "PT-01_Alm", "Pressure alarm"), "DisabledByConfiguration", 0, v.alarmDisabled);
  flag(pt, "OverrideState", 6, v.ioOverride);
  const prog = obj(app, udtType, "Control");
  flag(prog, "Enabled", 6, v.programEnabled);
  const progIn = prop(prog, "Input1", 6, "system.pt.Float", 65537, 0, null, null, null);
  if (v.binding)
    db.run("insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled) values (?,?,?,?,?)", [
      prog,
      progIn,
      pt,
      "Value",
      v.programDisabled ? 1 : 0,
    ]);
  if (!v.dropLog) {
    const log = obj(app, "trend.log.Interval", v.logName ?? "Setpoint_TL");
    const logged = prop(log, "LoggedPoint", 6, "system.pt.Double", 65537, 0, null, null, null);
    flag(log, "Enabled", 6, v.logEnabled);
    db.run(
      "insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled,TransferRate,DeltaFilter,Retransmit) values (?,?,?,?,?,?,?,0)",
      [
        log,
        logged,
        v.external ? 9000 : v.logSource === "Trend helper" ? helper : sp,
        "Value",
        v.logDisabled ? 1 : 0,
        v.logRate ?? 10,
        v.logDelta ?? 0,
      ],
    );
  }
  if (v.external) db.run("insert into ObjectInstancePath values (9000,'/Site/Servers/AS9/Application/Remote',0)");
  for (const [name, value] of Object.entries(v.serverProps ?? {})) prop(root, name, 0, "system.pt.String", 65537, 6, null, null, value);
  if (v.meter) {
    const meter = obj(root, v.meter, "Meter");
    prop(meter, "DeviceAddress", 0, "system.pt.Int32", 65537, 3, 1, null, null);
    if (v.meterIp) prop(meter, "IPAddress", 0, "system.pt.String", 65537, 6, null, null, v.meterIp);
    obj(meter, v.meterFolder ?? "modbus.folder.SlaveFolder", "Points");
  }
  if (v.functionCode) obj(app, `${udtType}fn`, "Range");
  if (v.diagram) {
    db.run(
      "insert into ObjectType(Id,Name,DisplayName,Base) values (30,'menta.Program','Function Block Program',''),(31,'udt.fbd1','','menta.Program')",
    );
    db.run("insert into ObjectTypeAncestor(ChildId,AncestorId) values (31,30)");
    const pump = obj(app, "udt.fbd1", "Pump control");
    const run = prop(pump, "Run", 6, "system.pt.Float", 65537, 0, null, null, null);
    db.run("insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled) values (?,?,?,'Value',0)", [
      pump,
      run,
      pt,
    ]);
  }
  if (v.bacnet) {
    const point = obj(app, "bacnet.point.analog.Value", "BV-01");
    for (const [name, value] of Object.entries(v.bacnet)) prop(point, name, 6, "system.pt.Double", 65537, 5, null, value, null);
  }
  const system = v.user || v.timeZone ? obj(root, "system.base.Folder", "System") : 0;
  if (v.user) {
    const user = obj(obj(obj(system, "system.base.Folder", "Domains"), "system.base.Folder", "Local"), "account.NSPUserAccount", v.user);
    if (v.permission) obj(user, "account.PathPermission", v.permission);
  }
  if (v.timeZone)
    prop(
      obj(obj(system, "system.base.Folder", "Time Settings"), "system.time.TimeZone", "Time Zone"),
      "LongName",
      0,
      "system.pt.String",
      65537,
      6,
      null,
      null,
      v.timeZone,
    );
  void spValue;

  const zip = new env.JSZip();
  zip.file(`${v.revision}.serverrevision`, "");
  zip.file(`${v.time ?? "20260101-000000"}.backuptime`, "");
  zip.file(`_Site_Servers_${v.server ?? "AS1"}.servername`, "");
  zip.file("server.AS-P.servertype", "");
  zip.file("Configuration/configuration.db", db.export());
  const typeXml = (name, base, script) => {
    const code = Buffer.from(script).toString("base64");
    const pe = `<PEObject Version="1"><Code Version="1">${code}</Code></PEObject>`
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    return `<ObjectType Name="${name}" Base="${base}"><Parameter Name="File"><InitValue Value="${pe}"/></Parameter></ObjectType>`;
  };
  const stem = udtType.split(".").pop();
  const folder = udtType.startsWith("private.") ? "UDT/pr/private/" : "UDT/pu/udt/x/";
  zip.file(`${folder}${stem}.xml`, typeXml(udtType, "script.Program", v.script));
  if (v.functionCode) zip.file(`${folder}${stem}fn.xml`, typeXml(`${udtType}fn`, "script.Function", v.functionCode));
  if (v.diagram) {
    zip.file("UDT/pu/udt/x/fbd1.xml", '<ObjectType Name="udt.fbd1" Base="menta.Program"></ObjectType>');
    zip.file("UDT/pu/udt/x/fbd1___AutFile.cdata", v.diagram);
  }
  db.close();
  return zip.generateAsync({ type: "uint8array" });
}
